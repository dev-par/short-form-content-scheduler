import type { Metadata } from "next";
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
    </main>
  );
}
