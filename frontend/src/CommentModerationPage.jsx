import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJson } from "./api.js";

const queuePath = "/api/admin/reviews";
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function PendingComment({ review, onRemove, onChanged, onAccessError }) {
  const request = useRef(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => request.current?.abort(), []);

  async function decide(status) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const { review: updated } = await fetchJson(`${queuePath}/${review.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, revision: review.revision }),
        signal: controller.signal
      });
      if (!controller.signal.aborted) onRemove(review.id, `Comment #${updated.id} was ${updated.status}.`);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 401 || failure.status === 403) {
        onAccessError(failure.status);
      } else if (failure.status === 409 && failure.code === "review_already_decided") {
        onRemove(review.id, `Comment #${review.id} has already been decided by a product manager.`);
      } else if (failure.status === 409 && failure.code === "review_changed") {
        onChanged(review.id);
      } else if (failure.status === 404) {
        onRemove(review.id, `Comment #${review.id} is no longer available.`);
      } else {
        setError("Could not save this decision. Please try again.");
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(false);
      }
    }
  }

  const titleId = `pending-comment-${review.id}`;
  return (
    <article className="order-history-card moderation-card" aria-labelledby={titleId}>
      <header className="order-history-header">
        <div>
          <h2 id={titleId}>{review.productName}</h2>
          <p>{review.author} · <time dateTime={review.createdAt}>{dateFormat.format(new Date(review.createdAt))}</time></p>
        </div>
        <p className="order-delivery-status">Moderation status <strong>{review.status === "pending" ? "Pending" : review.status}</strong></p>
      </header>
      <p className="review-text">{review.body}</p>
      <div className="moderation-actions">
        <button type="button" className="primary-button" aria-label={`Approve comment #${review.id}`}
          disabled={pending} onClick={() => decide("approved")}>Approve</button>
        <button type="button" className="outline-button" aria-label={`Reject comment #${review.id}`}
          disabled={pending} onClick={() => decide("rejected")}>Reject</button>
      </div>
      {pending && <p role="status">Saving decision for comment #{review.id}…</p>}
      {error && <p className="order-history-error" role="alert">{error}</p>}
    </article>
  );
}

export default function CommentModerationPage({ onBack, onSignIn }) {
  const heading = useRef(null);
  const request = useRef(null);
  const [queue, setQueue] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessError, setAccessError] = useState(null);
  const [notice, setNotice] = useState("");

  const denyAccess = useCallback((status) => {
    request.current?.abort();
    request.current = null;
    setQueue(null);
    setAccessError(status);
  }, []);

  const loadPage = useCallback(async (after = null) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ status: "pending" });
    if (after !== null) params.set("after", after);
    try {
      const { reviews, nextAfter } = await fetchJson(`${queuePath}?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setQueue((current) => {
        const rows = new Map((after === null ? [] : current.reviews).map((review) => [review.id, review]));
        for (const review of reviews) {
          if ((after === null || review.id > after) && !rows.has(review.id)) rows.set(review.id, review);
        }
        return { reviews: [...rows.values()], nextAfter };
      });
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (failure.status === 401 || failure.status === 403) denyAccess(failure.status);
      else setError(after === null ? "Could not load pending comments." : "Could not load more comments.");
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [denyAccess]);

  useEffect(() => {
    heading.current.focus();
    loadPage();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [loadPage]);

  function removeReview(id, message) {
    if (document.activeElement?.closest(`[aria-labelledby="pending-comment-${id}"]`)) heading.current.focus();
    setQueue((current) => current && ({ ...current, reviews: current.reviews.filter((review) => review.id !== id) }));
    setNotice(message);
  }

  function reloadChangedReview(id) {
    heading.current.focus();
    setNotice(`Comment #${id} was edited. Review the new version before deciding.`);
    setQueue(null);
    request.current?.abort();
    request.current = null;
    loadPage();
  }

  return (
    <main className="checkout-page delivery-page">
      <div className="page-container checkout-shell">
        <button type="button" className="login-back" onClick={onBack}>
          <ArrowLeft size={18} aria-hidden="true" /> Back to store
        </button>
        <div className="checkout-heading">
          <div>
            <p className="eyebrow">PRODUCT MANAGER</p>
            <h1 ref={heading} tabIndex={-1}>Moderate comments</h1>
            <p>Review pending comments before they appear on product pages.</p>
          </div>
        </div>
        <div className="delivery-list">
          {accessError ? (
            <div className="checkout-state">
              <p role="alert">{accessError === 401
                ? "Your session expired. Sign in again to moderate comments."
                : "Only product managers can moderate comments."}</p>
              {accessError === 401 && <button className="primary-button" type="button" onClick={onSignIn}>Sign in again</button>}
            </div>
          ) : (
            <>
              {notice && <p role="status">{notice}</p>}
              {loading && <p role="status">{queue ? "Loading more comments…" : "Loading pending comments…"}</p>}
              {queue && queue.reviews.length === 0 && queue.nextAfter === null && (
                <p className="checkout-state" role="status">No pending comments.</p>
              )}
              {queue?.reviews.map((review) => (
                <PendingComment key={review.id} review={review} onRemove={removeReview}
                  onChanged={reloadChangedReview} onAccessError={denyAccess} />
              ))}
              {error && <p className="order-history-error" role="alert">{error}</p>}
              {!queue && error && <button type="button" className="outline-button" onClick={() => loadPage()}>Try again</button>}
              {queue && queue.nextAfter !== null && (
                <button type="button" className="outline-button" disabled={loading}
                  onClick={() => loadPage(queue.nextAfter)}>Load more comments</button>
              )}
            </>
          )}
        </div>
      </div>
    </main>
  );
}
