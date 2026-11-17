import { Panel, PanelHeader } from "@ii/ui/live";
import { useEffect, useState } from "react";
import { call } from "../bridge";
import { Button } from "../kit";

/**
 * Settings (spec.md §16.8, Req 9.2): audio devices remembered on this computer, the account and
 * the app version. Device IDs only; the page never records here.
 */

type SettingsView = {
  version: string;
  apiUrl: string;
  micDeviceId: string | null;
  systemDeviceId: string | null;
};

export function Settings({
  user,
  workspaceName,
  onSignOut,
}: {
  user: { name: string; email: string };
  workspaceName: string | null;
  onSignOut: () => void;
}) {
  const [view, setView] = useState<SettingsView | null>(null);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    void call<SettingsView>("settings:get").then(setView);
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((d) => setMics(d.filter((x) => x.kind === "audioinput")))
      .catch(() => setMics([]));
  }, []);

  async function chooseMic(id: string) {
    const next = await call<Pick<SettingsView, "micDeviceId" | "systemDeviceId">>("settings:set", {
      micDeviceId: id || null,
    });
    setView((v) => (v ? { ...v, ...next } : v));
  }

  return (
    <div className="grid max-w-3xl gap-4">
      <Panel className="p-5 sm:p-6" label="Audio">
        <PanelHeader title="Audio" subtitle="Remembered on this computer" />
        <label htmlFor="mic" className="mt-4 block text-[13px] font-medium">
          Microphone
        </label>
        <select
          id="mic"
          className="mt-1.5 h-11 w-full rounded-xl border border-line bg-white px-3 text-[13.5px]"
          value={view?.micDeviceId ?? ""}
          onChange={(e) => void chooseMic(e.target.value)}
        >
          <option value="">System default</option>
          {mics
            .filter((m) => m.deviceId && m.deviceId !== "default")
            .map((m, i) => (
              <option key={m.deviceId} value={m.deviceId}>
                {m.label || `Microphone ${i + 1}`}
              </option>
            ))}
        </select>
        <p className="mt-2 text-[12px] text-subtle">
          For video calls, wear headphones so the candidate&apos;s voice isn&apos;t picked up twice.
        </p>
      </Panel>
      <Panel className="p-5 sm:p-6" label="Account">
        <PanelHeader title="Account" />
        <dl className="mt-4 grid gap-3 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-[12px] text-subtle">Signed in as</dt>
            <dd className="mt-0.5 font-medium">{user.name}</dd>
            <dd className="text-muted">{user.email}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-subtle">Workspace</dt>
            <dd className="mt-0.5 font-medium">{workspaceName ?? "—"}</dd>
          </div>
        </dl>
        <Button variant="secondary" className="mt-5" onClick={onSignOut}>
          Sign out
        </Button>
      </Panel>
      <Panel className="p-5 sm:p-6" label="About">
        <PanelHeader title="About" />
        <dl className="mt-4 grid gap-3 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-[12px] text-subtle">App version</dt>
            <dd className="mt-0.5 font-medium tabular-nums">{view?.version ?? "…"}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-subtle">Server</dt>
            <dd className="mt-0.5 truncate font-medium">{view?.apiUrl ?? "…"}</dd>
          </div>
        </dl>
      </Panel>
    </div>
  );
}
