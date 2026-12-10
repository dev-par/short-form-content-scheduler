import Link from "next/link";

export function StudioHeader({ view }: { view: "composer" | "calendar" }) {
  return (
    <header className="studio-header">
      <Link className="wordmark" href="/">Mikeypar Studio</Link>
      <nav className="studio-nav" aria-label="Studio">
        <Link href="/" aria-current={view === "composer" ? "page" : undefined}>Composer</Link>
        <Link href="/calendar" aria-current={view === "calendar" ? "page" : undefined}>Calendar</Link>
      </nav>
      <a className="manage-link" href="https://publish.buffer.com/settings/channels">
        Manage in Buffer <span aria-hidden="true">↗</span>
      </a>
    </header>
  );
}
