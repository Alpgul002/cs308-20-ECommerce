import { LogIn, Star } from "lucide-react";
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

const ratingReasons = {
  purchase_required: "You can rate this product after a paid purchase is delivered.",
  delivery_required: "You can rate this product once your order is delivered."
};

function ProductRating({ feedback, user, busy, onSubmit, onSignIn, result }) {
  const [draft, setDraft] = useState(null);
  const { average, count, myRating } = feedback.rating ?? { average: null, count: 0, myRating: null };
  const selected = draft ?? myRating;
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
      <h3 id="product-rating-title">Product ratings</h3>
      <p>
        {count > 0
          ? `${average.toFixed(1)} out of 5 · ${count} ${count === 1 ? "rating" : "ratings"}`
          : "No ratings yet."}
      </p>
      {user && myRating != null && <p>Saved rating: {myRating} out of 5</p>}
      {canRate && (
        <form className="rating-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            <legend>Your star rating</legend>
            <div className="rating-options">
              {[1, 2, 3, 4, 5].map((value) => (
                <label key={value} className="rating-option">
                  <input className="sr-only" type="radio" name="product-rating" value={value}
                    checked={selected === value} onChange={() => setDraft(value)}
                    aria-label={value === 1 ? "1 star" : `${value} stars`} />
                  <span><Star size={18} aria-hidden="true" />{value}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="outline-button" disabled={busy || selected == null || selected === myRating}>
            {result.pending ? "Saving rating…" : "Save rating"}
          </button>
        </form>
      )}
      {user && expired && (
        <button type="button" className="text-action" onClick={onSignIn}>Sign in again</button>
      )}
      {user && !feedback.canRate && !expired && (
        <p>{ratingReasons[feedback.eligibility?.reason] ?? "Rating is unavailable for this account."}</p>
      )}
      {result.pending && <p role="status">Saving your rating…</p>}
      {result.saved && <p role="status">Rating saved.</p>}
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

  return (
    <section className="shop-panel" aria-labelledby="feedback-title">
      <h2 id="feedback-title">Reviews</h2>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!feedback && !error && <p role="status">Loading reviews…</p>}
      {feedback && <>
        <ProductRating feedback={feedback} user={user} busy={busy} onSubmit={saveRating}
          onSignIn={onSignIn} result={ratingResult} />
        {feedback.reviews.length === 0 && <p>No published reviews yet.</p>}
        {feedback.reviews.map((review) => (
          <article key={review.id} className="published-review">
            <strong>{review.author}</strong>
            <p className="review-text">{review.body}</p>
          </article>
        ))}
        {myReview && (
          <section className="own-review" aria-labelledby="own-review-title">
            <h3 id="own-review-title">Your review</h3>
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
        ) : !myReview && !feedback.canReview && (
          <p role="status">
            {REVIEW_STATUS_MESSAGES[feedback.myReviewStatus] ?? ELIGIBILITY_MESSAGES[feedback.reviewReason]}
          </p>
        )}
      </>}
    </section>
  );
}
