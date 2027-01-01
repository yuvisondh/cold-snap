import "./sheet.css";
import { h, iconButton, replace } from "../dom";
import { calgary, clock } from "../format";
import { press } from "../look/parts";
import type { Face } from "../screen";
import { placeOf, take } from "./calendar";
import { forget, keep, kept, sameAs, type Class } from "./classes";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The week as it is read, with the weekend last. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** A class out of what somebody typed, or the one thing that is missing. */
export function typed({ course, place, days, time }: { course: string; place: string; days: number[]; time: string }, now: number): Class | string {
  const found = placeOf(place.toUpperCase()) ?? placeOf(place);
  if (!found) return "No building found. Write the room like EDC\u00a0281.";
  if (!days.length) return "Pick at least one day.";
  if (!time) return "When does it begin?";
  return { course: course.trim().toUpperCase(), ...found, days, time, from: calgary(now).toISOString().slice(0, 10), until: "", every: 1, except: [] };
}

/** Everything about somebody's classes: give them, see them, remove them. */
export function classesSheet(): Face {
  // The form is long enough to hide what the top says, so it answers for itself.
  const list = h("ul", { class: "times" }), said = h("p", { role: "status" }), heard = h("p", { role: "status" });
  const tell = (text: string, where = said) => { said.textContent = heard.textContent = ""; where.textContent = text; };
  const remove = press("Remove all", { second: true, onclick: () => { forget(); draw(); tell("All classes are removed."); } });
  const draw = () => {
    const all = kept();
    replace(list, ...[...new Set(all.map(sameAs))].map((key) => {
      const same = all.filter((c) => sameAs(c) === key), { course, spot, room, time } = same[0]!, days = WEEK.filter((day) => same.some((c) => c.days.includes(day)));
      return h("li", {}, h("span", { class: "code", style: "min-width: 2.8rem" }, spot), h("div", {}, h("b", {}, course || "Class"), h("br"), `${room && `${room}, `}${days.map((day) => DAYS[day]).join(" ")}, ${clock(Date.parse(`1970-01-01T${time}:00-06:00`))}`),
        iconButton(`Remove ${course || `${spot} ${room}`}`, "close", { onclick: () => { keep(kept().filter((c) => sameAs(c) !== key)); draw(); } }));
    }));
    remove.hidden = !all.length;
  };

  const read = async (file: File | undefined) => {
    if (!file) return;
    const { classes, said } = await take(file, Date.now());
    // A file that cannot be used leaves what was there.
    if (classes.length) keep(classes);
    draw();
    tell(said);
  };
  const file = h("input", { type: "file", accept: ".ics,text/calendar", hidden: true, onchange: () => { void read(file.files?.[0]); file.value = ""; } });

  const input = (label: string, props: Record<string, unknown>) => {
    const field = h("input", { class: "field", autocomplete: "off", ...props });
    return [h("label", {}, h("span", {}, label), field), field] as const;
  };
  const [courseLabel, course] = input("Course", { placeholder: "CPSC 331", maxLength: 20 });
  const [placeLabel, place] = input("Room", { placeholder: "EDC 281", maxLength: 60, required: true });
  const [timeLabel, time] = input("Begins", { type: "time", required: true, style: "color-scheme: dark" });
  const days = WEEK.map((day) => h("input", { type: "checkbox", value: String(day), "aria-label": DAYS[day] }));
  const form = h("form", { class: "stack", noValidate: true, onsubmit: (e: Event) => {
    e.preventDefault();
    const made = typed({ course: course.value, place: place.value, days: days.filter((d) => d.checked).map((d) => Number(d.value)), time: time.value }, Date.now());
    if (typeof made === "string") return tell(made, heard);
    keep([...kept(), made]);
    form.reset();
    draw();
    tell(`${made.course || "The class"} is added.`, heard);
  } }, courseLabel, placeLabel,
    h("fieldset", { class: "choice" }, h("legend", {}, "Days"), h("div", { class: "segments", style: "grid-auto-flow: row; grid-template-columns: repeat(auto-fill, minmax(3.2rem, 1fr))" }, ...days.map((box) => h("label", {}, box, h("span", { "aria-hidden": "true" }, DAYS[Number(box.value)]!.slice(0, 2)))))),
    timeLabel, heard, h("div", { class: "actions" }, press("Add", { type: "submit" })));

  const body = h("div", { class: "stack", ondragover: (e: Event) => e.preventDefault(), ondrop: (e: DragEvent) => { e.preventDefault(); void read(e.dataTransfer?.files[0]); } },
    h("p", {}, "Give your calendar file (.ics) or type a class. Only course, room, days and time are kept, and only on this device."),
    h("div", { class: "actions" }, press("Choose file", { onclick: () => file.click() }), file),
    said, h("div", { class: "stack" }, list, remove), h("details", {}, h("summary", {}, "Type a class"), form));
  draw();
  return { name: "classes", title: "My classes", side: "right", body };
}
