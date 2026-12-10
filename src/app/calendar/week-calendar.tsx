"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { calendarDay, getWeekDays, localDateKey, weekStartKey, type CalendarPost } from "@/lib/calendar";

type CalendarResponse = { posts?: CalendarPost[]; error?: string };
type WeekResult = { key: string; posts: CalendarPost[]; error?: string };

const subscribe = () => () => {};
const serverWeek = () => "";
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short" });
const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const weekLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const timeLabel = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const platforms: Record<string, string> = { youtube: "YouTube", instagram: "Instagram", tiktok: "TikTok" };

export function WeekCalendar() {
  const currentWeek = useSyncExternalStore(subscribe, weekStartKey, serverWeek);
  const [selection, setSelection] = useState("");
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<WeekResult | null>(null);
  const week = selection || currentWeek;
  const key = `${week}:${reload}`;

  useEffect(() => {
    if (!week) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      start: calendarDay(week, 0).toISOString(),
      end: calendarDay(week, 7).toISOString(),
    });

    async function load() {
      try {
        const response = await fetch(`/api/calendar?${params}`, { signal: controller.signal });
        const data = (await response.json()) as CalendarResponse;
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(data.posts)) {
          setResult({ key, posts: [], error: data.error ?? "Couldn’t load this week." });
          return;
        }
        setResult({ key, posts: data.posts });
      } catch {
        if (!controller.signal.aborted) setResult({ key, posts: [], error: "Couldn’t load this week." });
      }
    }
    void load();
    return () => controller.abort();
  }, [key, week]);

  if (!week) return <p className="notice" role="status">Loading calendar…</p>;

  const days = getWeekDays(week);
  const active = result?.key === key ? result : null;
  const today = localDateKey(new Date());
  const postsByDay = new Map<string, CalendarPost[]>();
  for (const post of active?.posts ?? []) {
    const day = localDateKey(new Date(post.time));
    const posts = postsByDay.get(day);
    if (posts) posts.push(post);
    else postsByDay.set(day, [post]);
  }

  function move(offset: number) {
    setSelection(localDateKey(calendarDay(week, offset)));
  }

  return (
    <section aria-label="Weekly publishing schedule">
      <div className="calendar-toolbar">
        <h2 aria-live="polite">{weekLabel.formatRange(days[0], days[6])}</h2>
        <div className="calendar-controls">
          <button type="button" aria-label="Previous week" onClick={() => move(-7)}>Previous</button>
          <button type="button" disabled={week === currentWeek} onClick={() => setSelection("")}>This week</button>
          <button type="button" aria-label="Next week" onClick={() => move(7)}>Next</button>
        </div>
      </div>

      {!active && <p className="notice" role="status">Loading posts…</p>}
      {active?.error && (
        <div className="calendar-error">
          <p role="alert">{active.error}</p>
          <button type="button" onClick={() => setReload((count) => count + 1)}>Try again</button>
        </div>
      )}
      {active && !active.error && (
        <ol className="calendar-grid" aria-label="Posts by day">
          {days.map((date) => {
            const day = localDateKey(date);
            const posts = postsByDay.get(day) ?? [];
            return (
              <li className="calendar-day" key={day} aria-current={day === today ? "date" : undefined}>
                <header className="calendar-day-heading">
                  <time dateTime={day}>
                    <span>{weekday.format(date)}</span>
                    <strong>{dateLabel.format(date)}</strong>
                  </time>
                  <span className="calendar-count" aria-label={`${posts.length} posts`}>{posts.length}</span>
                </header>
                {posts.length > 0 && (
                  <ul className="calendar-posts">
                    {posts.map((post) => (
                      <li className="calendar-post" key={post.id} data-platform={post.service}>
                        <span className="calendar-post-time">
                          <time dateTime={post.time}>{timeLabel.format(new Date(post.time))}</time>
                          <span data-status={post.status}>{post.status === "published" ? "Published" : "Scheduled"}</span>
                        </span>
                        {post.url ? (
                          <a href={post.url} target="_blank" rel="noreferrer">{platforms[post.service] ?? post.service}</a>
                        ) : <strong>{platforms[post.service] ?? post.service}</strong>}
                        <span className="calendar-post-account">@{post.channel.replace(/^@/, "")}</span>
                        {post.text && <p title={post.text}>{post.text}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
