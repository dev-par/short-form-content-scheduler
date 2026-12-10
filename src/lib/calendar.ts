export type CalendarPost = {
  id: string;
  channel: string;
  service: string;
  text: string;
  status: "scheduled" | "published";
  time: string;
  url: string | null;
};

const daysPerWeek = 7;

export function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function weekStartKey(date = new Date()) {
  const daysAfterMonday = (date.getDay() + 6) % daysPerWeek;
  return localDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - daysAfterMonday));
}

export function calendarDay(weekStart: string, offset: number) {
  const date = new Date(`${weekStart}T00:00:00`);
  date.setDate(date.getDate() + offset);
  return date;
}

export function getWeekDays(weekStart: string) {
  return Array.from({ length: daysPerWeek }, (_, offset) => calendarDay(weekStart, offset));
}
