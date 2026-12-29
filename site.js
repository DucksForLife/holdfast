import { mountAssistant } from "./assistant/mount.js";
import { App } from "./app.js";

const review = (check, details) => (args) => {
  const result = check(args);
  return result.ok ? details() : { refusal: result.reason };
};
const page = App.page;

export const reviews = {
  confirm_plan: review((args) => page.checkConfirm(args), () => page.confirmDetails()),
  undo_plan: review(() => page.checkUndo(), () => page.undoDetails()),
  settle_plan: review(() => page.checkSettle(), () => page.settleDetails()),
};

await mountAssistant({
  base: new URL("./", import.meta.url).href,
  greeting: "Tell me who is coming, when, and what the group needs. I will find a time that works for every business, hold it for free, and book only when you agree.",
  reviews,
});
