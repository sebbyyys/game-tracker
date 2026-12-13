import { useState } from "react";
import { ActivitySection, AboutSection } from "../components/settings/ActivityAbout.tsx";
import { ArtSection } from "../components/settings/ArtSection.tsx";
import { SteamSection } from "../components/settings/SteamSection.tsx";
import { TagsSection } from "../components/settings/TagsSection.tsx";
import { BackupSection, ImportSection } from "../components/settings/DataSections.tsx";
import { BandsSection, GoalsSection, PickScoreSection, PlatformsSection } from "../components/settings/TuningSections.tsx";
import { ErrorState, PageHead, Skeleton } from "../components/ui.tsx";
import { useSettings } from "../lib/queries.ts";
import "../styles/settings.css";

const NAV = [
  ["goals", "Goals and pace"],
  ["pick", "Pick score"],
  ["bands", "Bands and eras"],
  ["platforms", "Platforms"],
  ["tags", "Tags"],
  ["art", "Art and links"],
  ["backup", "Backup and restore"],
  ["import", "Import"],
  ["steam", "Steam"],
  ["activity", "Activity log"],
  ["api", "API and about"],
] as const;

export function SettingsPage() {
  const q = useSettings();
  const [cur, setCur] = useState<string>("goals");
  const go = (id: string) => {
    setCur(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <>
      <PageHead title="Settings" sub="Everything the tracker calculates from, plus backups and imports." />
      {q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Skeleton rows={8} />
      ) : (
        <div className="st-layout">
          <nav className="st-nav" aria-label="Settings sections">
            {NAV.map(([id, label]) => (
              <a key={id} href={`#${id}`} aria-current={cur === id ? "true" : undefined} onClick={(e) => { e.preventDefault(); go(id); }}>
                {label}
              </a>
            ))}
          </nav>
          <div className="st-body">
            <GoalsSection s={q.data} />
            <PickScoreSection s={q.data} />
            <BandsSection s={q.data} />
            <PlatformsSection s={q.data} />
            <TagsSection />
            <ArtSection />
            <BackupSection />
            <ImportSection />
            <SteamSection />
            <ActivitySection />
            <AboutSection />
          </div>
        </div>
      )}
    </>
  );
}
