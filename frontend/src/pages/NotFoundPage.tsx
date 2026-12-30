import { Link } from 'react-router';

/** A wrong address: says so, with one way back. */
export function NotFoundPage() {
  return (
    <main className="lost">
      <img src="/art/not-found.jpg" alt="" />
      <div>
        <h1>Page not found</h1>
        <p>This page does not exist, or it has moved.</p>
        <Link to="/" className="btn btn-light btn-lg">
          Back to Vidzzora
        </Link>
      </div>
    </main>
  );
}
