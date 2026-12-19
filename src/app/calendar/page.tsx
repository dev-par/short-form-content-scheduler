import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDraftOrganizations, listBufferChannels } from "@/lib/buffer";
import { RecentPosts } from "../recent-posts";
import { StudioHeader } from "../studio-header";
import { WeekCalendar } from "./week-calendar";

export const metadata: Metadata = { title: "Publishing calendar · Mikeypar Studio" };

export default function CalendarPage() {
  return (
    <main className="studio calendar-studio">
      <StudioHeader view="calendar" />
      <div className="page-heading calendar-heading">
        <h1>Publishing calendar</h1>
      </div>
      <WeekCalendar />
      <div className="calendar-drafts">
        <Suspense fallback={<p className="notice" role="status">Loading unscheduled drafts…</p>}>
          <UnscheduledDrafts />
        </Suspense>
      </div>
    </main>
  );
}

async function UnscheduledDrafts() {
  await connection();
  if (!process.env.BUFFER_API_KEY?.trim()) return null;
  const groups = await listBufferChannels().catch(() => null);
  if (!groups) return <p className="notice" role="status">Couldn’t load unscheduled drafts.</p>;
  return <RecentPosts organizations={getDraftOrganizations(groups)} draftsOnly />;
}
