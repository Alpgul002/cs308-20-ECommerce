import { BadgeCheck, Info, LogIn, MessageSquareText, Star } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchJson, sendJson } from "./api.js";

const ELIGIBILITY_MESSAGES = {
  sign_in_required: "Sign in to review or rate products you have received.",
  purchase_required: "Reviews and ratings are available after a paid purchase is delivered.",
  delivery_required: "You can review and rate this product once your order is delivered.",
  already_reviewed: "You have already reviewed this product."
};

const REVIEW_STATUS_MESSAGES = {
  pending: "Your review is awaiting approval.",
  rejected: "Your review was declined.",
  approved: "Your review is published."
};

async function loadFeedback(url) {
  const { reviews, canReview, reviewReason, myReviewStatus, myReview, canRate, eligibility, rating } = await fetchJson(url);
  return {
    canReview, reviewReason, myReviewStatus, myReview, canRate, eligibility, rating,
    reviews: reviews.map(({ id, author, body }) => ({ id, author, body }))
  };
}

const REVIEW_STATUS_LABELS = {
  pending: "Pending approval",
  rejected: "Declined",
  approved: "Published"
};

const ratingReasons = {
  purchase_required: "You can rate this product after a paid purchase is delivered.",
  delivery_required: "You can rate this product once your order is delivered."
};

function StarRow({ value, size = 16 }) {
  const filled = Math.round(value ?? 0);
  return (
    <span className="star-row" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={size} className={n <= filled ? "is-filled" : undefined} />)}
    </span>
  );
}

function initials(name) {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)[0] : "");
  return letters.toUpperCase() || "?";
}

function ProductRating({ feedback, user, busy, onSubmit, onSignIn, result, showReason }) {
  const [draft, setDraft] = useState(null);
  const [hover, setHover] = useState(null);
  const { average, count, myRating } = feedback.rating ?? { average: null, count: 0, myRating: null };
  const selected = draft ?? myRating;
  const highlighted = hover ?? selected ?? 0;
  const expired = result.status === 401;
  const canRate = user && feedback.canRate && !expired && result.status !== 403;

  async function submit(event) {
    event.preventDefault();
    if (!canRate || busy || selected == null || selected === myRating) return;
    await onSubmit(selected);
    setDraft(null);
  }

  return (
    <section className="product-rating" aria-labelledby="product-rating-title">
      <div className="rating-summary">
        <h3 id="product-rating-title" className="feedback-subtitle">Product ratings</h3>
        {count > 0 ? (
          <p className="rating-score">
            <strong>{average.toFixed(1)}</strong>
            <StarRow value={average} size={18} />
            <span>{` out of 5 · ${count} ${count === 1 ? "rating" : "ratings"}`}</span>
          </p>
        ) : (
          <p className="rating-score is-empty">
            <StarRow value={0} size={18} />
            <span>No ratings yet.</span>
          </p>
        )}
        {user && myRating != null && (
          <p className="rating-saved"><Star size={13} aria-hidden="true" />Saved rating: {myRating} out of 5</p>
        )}
      </div>
      {canRate && (
        <form className="rating-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            <legend>Your star rating</legend>
            <div className="rating-options" onMouseLeave={() => setHover(null)}>
              {[1, 2, 3, 4, 5].map((value) => (
                <label key={value} className={value <= highlighted ? "rating-option is-active" : "rating-option"}
                  onMouseEnter={() => setHover(value)}>
                  <input className="sr-only" type="radio" name="product-rating" value={value}
                    checked={selected === value} onChange={() => setDraft(value)}
                    aria-label={value === 1 ? "1 star" : `${value} stars`} />
                  <Star size={28} aria-hidden="true" />
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="rating-save" disabled={busy || selected == null || selected === myRating}>
            {result.pending ? "Saving rating…" : "Save rating"}
          </button>
        </form>
      )}
      {user && expired && (
        <button type="button" className="text-action" onClick={onSignIn}>Sign in again</button>
      )}
      {user && !feedback.canRate && !expired && showReason && (
        <p className="feedback-note">
          <Info size={16} aria-hidden="true" />
          {ratingReasons[feedback.eligibility?.reason] ?? "Rating is unavailable for this account."}
        </p>
      )}
      {result.pending && <p className="rating-status" role="status">Saving your rating…</p>}
      {result.saved && <p className="rating-status" role="status">Rating saved.</p>}
      {result.error && <p className="checkout-error" role="alert">{result.error}</p>}
    </section>
  );
}

export default function ProductFeedback({ productId, user, onSignIn }) {
  const url = `/api/products/${productId}/feedback`;
  const [feedback, setFeedback] = useState(null);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [ratingResult, setRatingResult] = useState({});
  const myReview = user ? feedback?.myReview : null;
  const trimmedBody = body.trim();
  const canSubmit = trimmedBody && (feedback?.canReview || (editing && trimmedBody !== myReview?.body));

  useEffect(() => {
    let active = true;
    setFeedback(null);
    setRatingResult({});
    setError("");
    setNotice("");
    setEditing(false);
    setConfirmDelete(false);
    setBody("");
    loadFeedback(url)
      .then((data) => { if (active) setFeedback(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [url, user?.id]);

  async function submitReview(event) {
    event.preventDefault();
    if (!user || !canSubmit || confirmDelete) return;
    if (myReview) await changeReview("PATCH", { body: trimmedBody, revision: myReview.revision });
    else await changeReview("POST", { body: trimmedBody });
  }

  async function changeReview(method, payload) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const path = method === "POST" ? `${url}/reviews` : `${url}/reviews/${myReview.id}`;
      const { review = null } = await sendJson(path, method, payload);
      const hasActiveReview = review && review.status !== "rejected";
      setFeedback((current) => ({
        ...current,
        myReview: review,
        myReviewStatus: review?.status ?? null,
        canReview: Boolean(current.eligibility?.eligible) && !hasActiveReview,
        reviewReason: hasActiveReview ? "already_reviewed" : current.eligibility?.reason,
        reviews: review?.status === "approved"
          ? current.reviews
          : current.reviews.filter(({ id }) => id !== myReview?.id)
      }));
      setBody("");
      setEditing(false);
      setConfirmDelete(false);
      if (method === "DELETE") setNotice("Review deleted.");
    } catch (err) {
      setError(err.message);
      if (err.status === 404 || err.status === 409) {
        try {
          setFeedback(await loadFeedback(url));
          setEditing(false);
          setConfirmDelete(false);
        } catch {
          // Keep the mutation error and draft if refreshing also fails.
        }
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function saveRating(value) {
    if (pending.current || !user || !feedback.canRate) return;
    pending.current = true;
    setBusy(true);
    setRatingResult({ pending: true });
    try {
      const { rating } = await sendJson(url + "/rating", "PUT", { value });
      setFeedback((current) => ({ ...current, rating }));
      setRatingResult({ saved: true });
    } catch (failure) {
      setRatingResult({
        status: failure.status,
        error: failure.status === 401
          ? "Your session expired. Sign in again to rate this product."
          : failure.message || "Could not save your rating. Please try again."
      });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const statusNotice = REVIEW_STATUS_MESSAGES[feedback?.myReviewStatus];
  const showNotice = Boolean(feedback && user && !myReview && !feedback.canReview);
  // When this notice explains a purchase or delivery requirement, the rating panel doesn't repeat it.
  const noticeReason = showNotice && !statusNotice ? feedback.reviewReason : null;
  const reviewNotice = showNotice ? statusNotice ?? ELIGIBILITY_MESSAGES[noticeReason] : null;

  return (
    <section className="shop-panel product-feedback" aria-labelledby="feedback-title">
      <h2 id="feedback-title">Reviews</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!feedback && !error && <p role="status">Loading reviews…</p>}
      {feedback && <>
        <ProductRating feedback={feedback} user={user} busy={busy} onSubmit={saveRating}
          onSignIn={onSignIn} result={ratingResult} showReason={!(noticeReason in ratingReasons)} />
        <div className="reviews-heading">
          <h3 className="feedback-subtitle">Customer reviews</h3>
          {feedback.reviews.length > 0 && <span className="reviews-count">{feedback.reviews.length}</span>}
        </div>
        {feedback.reviews.length === 0 && (
          <p className="reviews-empty"><MessageSquareText size={18} aria-hidden="true" />No published reviews yet.</p>
        )}
        {feedback.reviews.length > 0 && (
          <div className="review-list">
            {feedback.reviews.map((review) => (
              <article key={review.id} className="review-card">
                <span className="review-avatar" aria-hidden="true">{initials(review.author)}</span>
                <div className="review-body">
                  <p className="review-meta">
                    <strong>{review.author}</strong>
                    <span className="review-verified"><BadgeCheck size={14} aria-hidden="true" />Verified purchase</span>
                  </p>
                  <p className="review-text">{review.body}</p>
                </div>
              </article>
            ))}
          </div>
        )}
        {myReview && (
          <section className={`own-review is-${myReview.status}`} aria-labelledby="own-review-title">
            <div className="own-review-head">
              <h3 id="own-review-title">Your review</h3>
              <span className="review-status">{REVIEW_STATUS_LABELS[myReview.status]}</span>
            </div>
            <p role="status">{REVIEW_STATUS_MESSAGES[myReview.status]}</p>
            {confirmDelete ? (
              <>
                <p id="delete-review-prompt">Delete your review?</p>
                <div className="review-actions" role="group" aria-labelledby="delete-review-prompt">
                  <button type="button" className="primary-button" disabled={busy}
                    onClick={() => changeReview("DELETE", { revision: myReview.revision })}>Delete review</button>
                  <button type="button" className="outline-button" disabled={busy}
                    onClick={() => setConfirmDelete(false)}>Cancel</button>
                </div>
              </>
            ) : !editing && (
              <div className="review-actions">
                {feedback.eligibility?.eligible && (
                  <button type="button" className="outline-button" disabled={busy} onClick={() => {
                    setBody(myReview.body);
                    setEditing(true);
                    setError("");
                  }}>Edit review</button>
                )}
                <button type="button" className="outline-button" disabled={busy}
                  onClick={() => setConfirmDelete(true)}>Delete review</button>
              </div>
            )}
          </section>
        )}
        {user && !confirmDelete && (feedback.canReview || editing) && (
          <form className="review-form" onSubmit={submitReview}>
            <label htmlFor="review-body">{editing ? "Edit your review" : "Write a review"}</label>
            {editing && myReview?.status === "approved" && <p>Edited reviews need approval before they appear again.</p>}
            <textarea id="review-body" value={body} maxLength={2000} rows={4} required
              placeholder="What did you like? How is it working for you?"
              disabled={busy} onChange={(event) => setBody(event.target.value)} />
            <div className="review-actions">
              <button className="primary-button" type="submit" disabled={busy || !canSubmit}>
                {editing ? "Save changes" : myReview ? "Submit review again" : "Submit review"}
              </button>
              {editing && <button type="button" className="outline-button" disabled={busy} onClick={() => {
                setEditing(false);
                setBody("");
                setError("");
              }}>Cancel</button>}
            </div>
          </form>
        )}
        {!user ? (
          <div className="review-signin">
            <LogIn size={18} aria-hidden="true" />
            <p>{ELIGIBILITY_MESSAGES.sign_in_required}</p>
            <button type="button" className="review-signin-button" aria-label="Sign in to review or rate"
              onClick={onSignIn}>Sign in</button>
          </div>
        ) : reviewNotice && (
          <p className="feedback-note" role="status"><Info size={16} aria-hidden="true" />{reviewNotice}</p>
        )}
      </>}
    </section>
  );
}
