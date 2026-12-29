// One dialog for every question that needs the visitor's answer: what will happen, where
// it goes and with what details. Escape and closing always mean no.

/** @return A promise of true only when the visitor pressed the confirm button. */
export function ask({ title, sentence, rows = [], exact, confirm, decline }) {
  return new Promise((resolve) => {
    const make = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    const dialog = make("dialog", undefined, "hf-ask");
    const heading = make("h2", title);
    heading.id = "hf-ask-title";
    heading.tabIndex = -1; // Focus starts here, so a stray Enter answers nothing.
    heading.autofocus = true;
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.append(heading, make("p", sentence));
    if (rows.length) {
      const list = make("dl");
      for (const [label, value] of rows) list.append(make("dt", label), make("dd", String(value)));
      dialog.append(list);
    }
    if (exact) {
      const details = make("details");
      details.append(make("summary", "Exactly what is sent"), make("pre", exact));
      dialog.append(details);
    }
    const buttons = make("div", undefined, "hf-ask-buttons");
    const yes = make("button", confirm, "hf-yes");
    yes.addEventListener("click", () => dialog.close("yes"));
    const no = make("button", decline, "hf-no");
    no.addEventListener("click", () => dialog.close("no"));
    buttons.append(yes, no);
    dialog.append(buttons);
    const back = document.activeElement;
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (back?.isConnected) back.focus({ preventScroll: true });
      resolve(dialog.returnValue === "yes");
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
