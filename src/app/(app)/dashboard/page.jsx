"use client";

import Dashboard from "@/components/journal/Dashboard";
import { regionSettings } from "@/lib/regions";
import { useJournal } from "../JournalContext";

export default function DashboardPage() {
  const { closed, banking, accountSize, diary, flows,
          trades, ownDiaryCount, needStopsCount, assumedStopsCount,
          profile, userId, openNewTrade, all, bookRegion } = useJournal();
  /* The size the user set, never the layout's stand-in, and nothing for the
     sample book: "62% of your capital" must be about their own money. */
  const funded = trades.length ? Number(regionSettings(profile, bookRegion).account_size) || 0 : 0;
  return (
    <Dashboard closed={closed} banking={banking} accountSize={accountSize} diary={diary} flows={flows}
               gauge={{ profile, book: bookRegion, all, capital: funded }}
               firstWeek={{
                 trades: trades.length, needStops: needStopsCount, assumedStops: assumedStopsCount,
                 diary: ownDiaryCount, onboardedAt: profile?.onboarded_at, userId,
                 onNewTrade: openNewTrade,
               }} />
  );
}
