import type { Link, Platform } from './data';

export function PlatformIcon({ platform }: { platform: Platform }) {
  return <img className="platform-icon" width="25" height="25" src={'/admin/platforms/' + platform + '.svg'} alt="" />;
}

export function Links({ name, links }: { name: string; links: Link[] }) {
  if (!links.length) return null;
  return <details><summary>{name} · {links.length}</summary>
    {links.map(link => /^https?:\/\//i.test(link.url) &&
      <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.title || link.url} · {link.site}</a>)}
  </details>;
}
