import { useEffect } from 'react';
import { useRouteError } from 'react-router';
import { reportError } from '../api/report';

/** After an update the parts of the old version are gone, so a page left open cannot load its next one. */
const isOldVersion = (e: unknown) => e instanceof Error && /dynamically imported module|importing a module script|preload CSS/i.test(e.message);
const RELOADED = 'vidzzora.reloaded';

/** Shown instead of a page that broke, in the look of the "not found" page. */
export function CrashPage() {
  const error = useRouteError();
  useEffect(() => {
    if (isOldVersion(error) && Date.now() - Number(sessionStorage.getItem(RELOADED)) > 60_000) {
      sessionStorage.setItem(RELOADED, String(Date.now()));
      location.reload();
      return;
    }
    document.title = 'Something went wrong | Vidzzora';
    reportError(error);
  }, [error]);
  return (
    <main className="lost">
      <img src="/art/not-found.jpg" alt="" />
      <div role="alert">
        <h1>Something went wrong</h1>
        <p>This page stopped working. Your saved work is safe.</p>
        {/* A full page load, because the broken page may have left something behind. */}
        <a href={location.pathname + location.search} className="btn btn-light btn-lg">
          Load the page again
        </a>
      </div>
    </main>
  );
}
