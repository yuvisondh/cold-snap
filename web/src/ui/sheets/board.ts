import { challengeFor, friendCode, type Board, type Row } from "../../game";
import { button, h, replace } from "../dom";
import { percent, plural, raceTime } from "../format";
import { post, scores } from "../race";
import { save } from "../saves";
import type { Face } from "../screen";

const ranks = (rows: Row[]) => h("ol", { class: "ranks" }, ...rows.map((row) =>
  h("li", { class: row.nickname === save.nickname && row.code ? "me" : "" }, h("span", {}, String(row.rank)), h("b", {}, row.nickname), h("span", { class: "quiet" }, `${percent(row.indoorShare)} inside`), h("b", {}, raceTime(row.ms)))));

function friends(board: Board): HTMLElement {
  const code = h("b", {}, "…");
  void friendCode(save.player).then((text) => { code.textContent = `${text.slice(0, 4)}-${text.slice(4)}`; });
  const input = h("input", { class: "field", id: "friend", autocomplete: "off", placeholder: "Friend's code", "aria-label": "Friend's code", maxLength: 9 });
  const note = h("p", { class: "quiet", role: "status" });
  const add = (e: Event) => {
    e.preventDefault();
    const added = save.addFriend(input.value) !== false;
    note.textContent = added ? "Added. Their times show here from now on." : "That is not a friend code. It looks like ABCD-2345.";
    if (added) { void scores(true); input.value = ""; }
  };
  return h("div", { class: "stack" }, h("h3", {}, "Friends"), board.friends.length > 0 && ranks(board.friends),
    h("p", {}, "Your code is ", code, ". Swap codes to race each other's ghosts."),
    h("form", { class: "actions", onsubmit: add }, input, h("button", { type: "submit", class: "side" }, "Add")), note);
}

/** Today's times, yours and your friends'. */
export function boardSheet(): Face {
  const times = h("div", { class: "stack" }, h("p", { class: "quiet" }, "Loading"));
  void scores().then((board) => replace(times,
    !board ? h("p", {}, "The times cannot be reached. You can still race, and yours is kept in this browser.")
    : board.top.length ? ranks(board.top.slice(0, 10)) : h("p", {}, "Nobody has finished today. Be the first."),
    board && friends(board)));
  // A run that could not be sent when it finished, for example without a connection.
  const { today: run } = save;
  const unsent = run?.day === challengeFor(Date.now()).date && run.recording && !run.sent;
  return { name: "board", title: "Today", body: h("div", { class: "stack" },
    unsent && h("div", { class: "actions" }, button("Post time", { class: "main", onclick: () => void post() })), times,
    save.daysPlayed > 0 && h("p", { class: "quiet" }, `You have raced on ${plural(save.daysPlayed, "day")}.`)) };
}
