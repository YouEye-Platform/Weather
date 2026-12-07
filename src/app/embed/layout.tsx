/**
 * Embed Layout — Widget mode (no header, transparent background)
 *
 * Wraps /embed/* routes. Injects CSS to hide the app header
 * (from root layout) and makes background transparent so widget
 * content blends into the YE-UI dashboard container.
 *
 * Emits the youeye:ready / youeye:resize protocol, and turns a plain click on
 * an <a target="_top"> into { type: "youeye:open", url }: the dashboard opens
 * url (the app's own origin only), since its frames may not navigate the top
 * window.
 */

const EMBED_CSS = `
  header, nav { display: none !important; }
  .ye-mobile-shell-only { display: none !important; }
  html, body { background: transparent !important; margin: 0; padding: 0; overflow: hidden; }
  main { margin: 0 !important; padding: 0 !important; }
`;

const EMBED_PROTOCOL_SCRIPT = `
  (function() {
    if (window.parent === window) return;
    var readySent = false;
    var resizeTimer = 0;
    function postReady() {
      if (readySent) return;
      readySent = true;
      window.parent.postMessage({ type: "youeye:ready" }, "*");
    }
    function measureHeight() {
      var body = document.body;
      var html = document.documentElement;
      return Math.max(
        body ? body.scrollHeight : 0,
        body ? body.offsetHeight : 0,
        html ? html.scrollHeight : 0,
        html ? html.offsetHeight : 0,
        html ? html.clientHeight : 0
      );
    }
    function postResize() {
      var height = Math.ceil(measureHeight());
      if (height > 0) window.parent.postMessage({ type: "youeye:resize", height: height }, "*");
    }
    function scheduleResize() {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function() {
        postReady();
        postResize();
      }, 100);
    }
    function boot() {
      postReady();
      scheduleResize();
      if ("ResizeObserver" in window) {
        var observer = new ResizeObserver(scheduleResize);
        observer.observe(document.documentElement);
        if (document.body) observer.observe(document.body);
      }
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", boot, { once: true });
    } else {
      boot();
    }
    window.addEventListener("load", scheduleResize);
    window.addEventListener("resize", scheduleResize);
    document.addEventListener("click", function(e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[target="_top"]') : null;
      if (!a || typeof a.href !== "string" || !a.href) return;
      e.preventDefault();
      window.parent.postMessage({ type: "youeye:open", url: a.href }, "*");
    });
  })();
`;

export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: EMBED_CSS }} />
      <script dangerouslySetInnerHTML={{ __html: EMBED_PROTOCOL_SCRIPT }} />
      {children}
    </>
  );
}
