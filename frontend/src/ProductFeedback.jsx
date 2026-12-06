import { Star } from "lucide-react";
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
  rejected: "Your review was declined."
};

function LikeButton({ liked, likes, disabled, label, onClick }) {
  return (
    <button type="button" className="text-action" disabled={disabled}
      aria-label={label} aria-pressed={Boolean(liked)} onClick={onClick}>
      {liked ? "Liked" : "Like"} · {likes}
    </button>
  );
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
      {(!user || expired) && (
        <button type="button" className="text-action" onClick={onSignIn}>
          {expired ? "Sign in again" : "Sign in to rate"}
        </button>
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
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [ratingResult, setRatingResult] = useState({});

  useEffect(() => {
    let active = true;
    setFeedback(null);
    setRatingResult({});
    setError("");
    fetchJson(url)
      .then((data) => { if (active) setFeedback(data); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [url, user?.id]);

  async function update(path, method, data) {
    if (!user) {
      onSignIn();
      return;
    }
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await sendJson(url + path, method, data);
      if (method === "POST") setBody("");
      setFeedback(await fetchJson(url));
    } catch (err) {
      setError(err.message);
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
      {!feedback && !error && <p role="status">Loading reviews…</p>}
      {feedback && <>
        <ProductRating feedback={feedback} user={user} busy={busy} onSubmit={saveRating}
          onSignIn={onSignIn} result={ratingResult} />
        <LikeButton {...feedback} label="Like this product" disabled={busy}
          onClick={() => update("/like", "PUT", { liked: !feedback.liked })} />
        {feedback.reviews.length === 0 && <p>No published reviews yet.</p>}
        {feedback.reviews.map((review) => (
          <article key={review.id} className="shop-record">
            <strong>{review.author}</strong>
            <p className="review-text">{review.body}</p>
            <LikeButton {...review} label={`Like review by ${review.author}`} disabled={busy}
              onClick={() => update(`/reviews/${review.id}/like`, "PUT", { liked: !review.liked })} />
          </article>
        ))}
        {feedback.canReview && (
          <form className="review-form" onSubmit={(event) => {
            event.preventDefault();
            update("/reviews", "POST", { body });
          }}>
            <label htmlFor="review-body">Write a review</label>
            <textarea id="review-body" value={body} maxLength={2000} rows={4} required
              onChange={(event) => setBody(event.target.value)} />
            <button className="primary-button" type="submit" disabled={busy || !body.trim()}>
              Submit review
            </button>
          </form>
        )}
        {!feedback.canReview && (
          <p role="status">
            {REVIEW_STATUS_MESSAGES[feedback.myReviewStatus] ?? ELIGIBILITY_MESSAGES[feedback.reviewReason]}
          </p>
        )}
      </>}
    </section>
  );
}
