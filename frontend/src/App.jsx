import { useEffect, useState } from "react";
import "./styles.css";

const emptyFilters = { city: "", platform: "", month: "", rating: "" };

async function api(path, options = {}) {
  const response = await fetch(`/api/${path}`, options);
  const data = await response.json();
  if (!response.ok) {
    throw new Error(typeof data === "string" ? data : data.detail || (Array.isArray(data) ? data.join(" ") : "Request failed."));
  }
  return data;
}

function queryString(values) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value !== "")).toString();
}

function SentimentCounts({ item }) {
  return <span className="sentiment-counts">
    <span className="positive">{item.positive} positive</span>
    <span className="negative">{item.negative} negative</span>
    <span className="neutral">{item.neutral} neutral</span>
  </span>;
}

export default function App() {
  const [filters, setFilters] = useState(emptyFilters);
  const [selection, setSelection] = useState({ theme: "", sub_theme: "" });
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [summary, setSummary] = useState(null);
  const [reviews, setReviews] = useState(null);
  const [status, setStatus] = useState(null);
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const processing = status?.jobs.some((job) => ["queued", "running"].includes(job.status));
  const shouldRefresh = status?.jobs.some((job) => ["queued", "running", "waiting_key"].includes(job.status));
  const labelsReady = status?.jobs.length > 0 && status.jobs.every((job) => job.status === "complete");
  const selectedTheme = summary?.themes.find((theme) => String(theme.id) === String(selection.theme));

  // One fetch per screen change. Abort old requests if a filter changes quickly.
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    const options = { signal: controller.signal };
    Promise.all([
      api(`summary?${queryString(filters)}`, options),
      api(`reviews?${queryString({ ...filters, ...selection, page })}`, options),
      api("status", options),
    ]).then(([nextSummary, nextReviews, nextStatus]) => {
      setSummary(nextSummary);
      setReviews(nextReviews);
      setStatus(nextStatus);
      setError("");
    }).catch((err) => {
      if (err.name !== "AbortError") setError(err.message || "Could not connect to the server.");
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
  }, [filters, selection, page, refresh]);

  useEffect(() => {
    if (!shouldRefresh) return;
    const timer = setInterval(() => setRefresh((value) => value + 1), 4000);
    return () => clearInterval(timer);
  }, [shouldRefresh]);

  function selectTheme(theme = "", sub_theme = "") {
    setSelection({ theme, sub_theme });
    setPage(1);
  }

  function updateFilter(field, value) {
    setFilters((current) => ({ ...current, [field]: value }));
    setSelection({ theme: "", sub_theme: "" });
    setPage(1);
  }

  async function upload(event) {
    event.preventDefault();
    if (!file) return;
    setUploading(true);
    setError("");
    const body = new FormData();
    body.append("file", file);
    try {
      await api("import", { method: "POST", body });
      setFile(null);
      event.target.reset();
      setFilters(emptyFilters);
      selectTheme();
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function retry(jobId) {
    try {
      await api(`jobs/${jobId}/retry`, { method: "POST" });
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  return <main>
    <header>
      <div>
        <p className="eyebrow">Zesto · Customer feedback</p>
        <h1>Review Insights</h1>
        <p className="muted">See what needs attention, then read the reviews behind it.</p>
      </div>
      {labelsReady && <a className="button secondary" href="/api/export/labels.csv">Download labels</a>}
    </header>

    <section className="panel upload-panel" aria-label="Import reviews">
      <div><h2>Upload reviews</h2><p className="muted">Choose a reviews CSV with up to 1,000 rows.</p></div>
      <form onSubmit={upload}>
        <label className="sr-only" htmlFor="csv">Reviews CSV</label>
        <input id="csv" type="file" accept=".csv,text/csv" required onChange={(event) => setFile(event.target.files[0])} />
        <button type="submit" disabled={!file || uploading}>{uploading ? "Uploading…" : "Import CSV"}</button>
      </form>
    </section>

    {error && <div className="notice error" role="alert">{error} <button className="text-button" onClick={() => setRefresh((value) => value + 1)}>Try again</button></div>}
    {status && !status.llm_configured && <div className="notice" role="status">
      <strong>Analysis needs an API key.</strong> Add the selected provider's key to .env (GEMINI_API_KEY or OPENAI_API_KEY), then recreate the backend and worker containers. Uploaded reviews are saved and will be analysed when a key is configured.
    </div>}
    {status?.jobs.filter((job) => job.status !== "complete").map((job) => <div key={job.id} className={`notice ${job.status === "failed" ? "error" : ""}`} role="status">
      {job.status === "failed" ? <><strong>Import {job.id} needs attention.</strong> {job.error} <button className="text-button" onClick={() => retry(job.id)}>Retry analysis</button></>
        : job.status === "waiting_key" ? `Import ${job.id}: ${job.total} reviews saved. Waiting for an API key.`
          : <><strong>{job.status === "queued" ? "Waiting to analyse" : "Analysing reviews"}</strong> · {job.processed} of {job.total} complete<progress value={job.processed} max={job.total} /></>}
    </div>)}

    {!summary && !error && <p role="status">Loading your dashboard…</p>}
    {summary && <>
      <section className="filters panel" aria-label="Filter reviews">
        {[
          ["city", "City", summary.filters.cities],
          ["platform", "Platform", summary.filters.platforms],
          ["month", "Month", summary.filters.months],
          ["rating", "Rating", ["1", "2", "3", "4", "5"]],
        ].map(([field, title, options]) => <label key={field}>{title}
          <select value={filters[field]} onChange={(event) => updateFilter(field, event.target.value)}>
            <option value="">All {field === "city" ? "cities" : `${title.toLowerCase()}s`}</option>
            {options.map((value) => <option key={value} value={value}>{field === "rating" ? `${value} / 5` : value}</option>)}
          </select>
        </label>)}
        <button className="secondary" onClick={() => { setFilters(emptyFilters); selectTheme(); }}>Reset filters</button>
      </section>

      <section className="stats" aria-label="Overview">
        <div><strong>{summary.total_reviews}</strong><span>Reviews</span></div>
        <div><strong>{summary.analysed_reviews}</strong><span>Analysed</span></div>
        <div><strong>{summary.theme_count}</strong><span>Themes</span></div>
        <div><strong>{summary.negative_mentions}</strong><span>Negative mentions</span></div>
      </section>

      <div className="section-heading">
        <div><h2>What customers are talking about</h2><p className="muted">Most negative mentions first. A review can appear in several themes.</p></div>
        {summary.themes.length > 0 && <a className="button secondary" href={`/api/export/summary.csv?${queryString(filters)}`}>Download summary</a>}
      </div>
      {processing && summary.themes.length > 0 && <p className="muted">Partial results · counts update as analysis finishes.</p>}
      <div className="dashboard" aria-busy={busy}>
        <section className="panel themes" aria-label="Themes and sub-themes">
          {summary.themes.length === 0 && <p className="empty">{summary.total_reviews === 0 ? "No reviews match these filters. Upload a CSV or reset the filters." : "No themes yet. Results will appear here after analysis."}</p>}
          {summary.themes.map((theme) => <div className="theme-group" key={theme.id}>
            <button className={`theme-button ${String(selection.theme) === String(theme.id) && !selection.sub_theme ? "selected" : ""}`} onClick={() => selectTheme(theme.id)} aria-pressed={String(selection.theme) === String(theme.id) && !selection.sub_theme}>
              <span className="theme-title"><strong>{theme.name === "NONE" ? "No specific topic" : theme.name}</strong><span>{theme.count} reviews</span></span>
              <span className="sentiment-bar" aria-hidden="true">
                {["positive", "negative", "neutral"].map((sentiment) => <span key={sentiment} className={sentiment} style={{ width: `${theme[sentiment] / theme.count * 100}%` }} />)}
              </span>
              <SentimentCounts item={theme} />
            </button>
            {theme.sub_themes.map((sub) => <button key={sub.name} className={`sub-theme ${String(selection.theme) === String(theme.id) && selection.sub_theme === sub.name ? "selected" : ""}`} onClick={() => selectTheme(theme.id, sub.name)} aria-pressed={String(selection.theme) === String(theme.id) && selection.sub_theme === sub.name}>
              <span>{sub.name === "NONE" ? "No specific topic" : sub.name} · {sub.count}</span>
              <SentimentCounts item={sub} />
            </button>)}
          </div>)}
        </section>

        <section className="panel evidence" aria-label="Review evidence">
          <div className="section-heading">
            <div><h2>{selection.sub_theme || (selectedTheme?.name === "NONE" ? "No specific topic" : selectedTheme?.name) || "All reviews"}</h2><p className="muted">{reviews?.count ?? 0} reviews</p></div>
            {selection.theme && <button className="text-button" onClick={() => selectTheme()}>Show all</button>}
          </div>
          {busy && <p className="muted" role="status">Updating…</p>}
          {!reviews?.results.length && <p className="empty">No reviews to show.</p>}
          {reviews?.results.map((review) => <article className="review" key={review.review_id}>
            <div className="review-meta"><strong>{review.rating} / 5</strong><span>{review.city} · {review.platform} · {review.date}</span></div>
            <p>{review.review_text || "(Empty review)"}</p>
            <div className="tags">{review.labels.map((label) => <span key={label.theme_id} className={`tag ${label.sentiment}`}>
              {label.theme === "NONE" ? "No specific topic" : `${label.theme} / ${label.sub_theme}`} · {label.sentiment}
            </span>)}{!review.processed && <span className="muted">Awaiting analysis</span>}</div>
            <small className="muted">{review.review_id}</small>
          </article>)}
          {reviews && reviews.pages > 1 && <nav className="pagination" aria-label="Review pages">
            <button className="secondary" disabled={reviews.page === 1 || busy} onClick={() => setPage(reviews.page - 1)}>Previous</button>
            <span>Page {reviews.page} of {reviews.pages}</span>
            <button className="secondary" disabled={reviews.page === reviews.pages || busy} onClick={() => setPage(reviews.page + 1)}>Next</button>
          </nav>}
        </section>
      </div>
    </>}
    <footer>Review Insights · Synthetic feedback for the Zesto take-home exercise</footer>
  </main>;
}
