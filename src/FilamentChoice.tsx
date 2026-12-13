import { useEffect, useRef } from "react";
import { colorFamily, matchesColorway } from "../server/colorway.mjs";
import { confirmAction } from "./Confirm";
import type { Machine } from "./live-workspace";

type Spool = NonNullable<Machine["external"]>;
type Filament = { id: number; type: string; color?: string };
const material = (s: string) => s.toUpperCase().split(/[ -]/)[0];
const tone = (hex?: string) => (hex && /^#?[\da-f]{6}$/i.test(hex) ? colorFamily(hex) : "unknown");
function color(s?: Spool | null) {
  const name = tone(s?.color);
  return s?.transparent && ["grey", "white", "unknown"].includes(name) ? "transparent" : name;
}
export function useSelection(
  machine: Machine | undefined,
  filaments: Filament[] = [],
  mapping: number[],
  ams: boolean,
  orderColor = "",
  pinned = false,
) {
  const warnings: string[] = [];
  let invalid =
    !machine ||
    machine.stale ||
    machine.connected === false ||
    (!!machine.rawState && !["IDLE", "FINISH", "FAILED"].includes(machine.rawState)) ||
    machine.calibration === "Calibrating" ||
    ["Sending", "Calibrating"].includes(machine?.displayState || "");
  for (const f of filaments) {
    const slot = mapping[f.id - 1];
    const spool = ams ? machine?.trays?.find((t) => t.slot === slot && t.type) : machine?.external;
    if (ams && !spool) invalid = true;
    const want = orderColor || (pinned ? "" : tone(f.color));
    const actual = color(spool);
    const ok = orderColor
      ? !!spool?.color && matchesColorway(spool.color, orderColor)
      : !want || actual === want || (actual === "transparent" && ["grey", "white"].includes(want));
    if (!spool?.type || material(spool.type) !== material(f.type) || !ok || actual === "unknown" || want === "unknown") {
      warnings.push(
        (ams ? (slot >= 0 ? "Slot " + (slot + 1) : "Choose a slot") : "External spool") +
          " · " +
          actual +
          " " +
          (spool?.type || "material unknown") +
          ". Requested " +
          want +
          " " +
          f.type +
          ".",
      );
    }
  }
  const key = JSON.stringify([
    machine?.id,
    mapping,
    ams,
    filaments,
    orderColor,
    pinned,
    machine?.trays?.map((t) => [t.slot, t.type, t.color, t.transparent]),
    machine?.external,
    invalid,
  ]);
  const current = useRef<string | null>(key);
  useEffect(() => {
    current.current = key;
    return () => {
      current.current = null;
    };
  }, [key]);
  async function approve() {
    if (invalid) return false;
    if (
      warnings.length &&
      !(await confirmAction({
        title: "Check filament before printing",
        body: warnings.join(" "),
        confirmLabel: "Use selected filament",
      }))
    )
      return false;
    return current.current === key;
  }
  return { invalid, warnings, approve, key };
}

export function FilamentChoice({
  f,
  machine,
  mapping,
  choose,
}: {
  f: Filament;
  machine: Machine;
  mapping: number[];
  choose: (m: number[]) => void;
}) {
  const selected = mapping[f.id - 1];
  return (
    <fieldset className="slot-picker">
      <legend>
        Spool for {f.type} · Filament {f.id}
      </legend>
      <div>
        {[0, 1, 2, 3].map((slot) => {
          const tray = machine.trays?.find((t) => t.slot === slot && t.type);
          return (
            <label key={slot}>
              <input
                type="radio"
                name={"slot-" + machine.id + "-" + f.id}
                disabled={!tray}
                checked={selected === slot && !!tray}
                onChange={() => {
                  const next = [...mapping];
                  next[f.id - 1] = slot;
                  choose(next);
                }}
              />
              <span>
                <b>Slot {slot + 1}</b>
                <br />
                {tray ? (
                  <>
                    <i className="color-dot" style={{ background: tray.color || "transparent" }} /> {color(tray)} {tray.type}
                  </>
                ) : (
                  "Empty"
                )}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
