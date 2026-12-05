import { createRequire } from "node:module";
import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const require = createRequire(import.meta.url);
const requireFromAntd = createRequire(require.resolve("antd"));
const requireFromSheet = createRequire(require.resolve("@smartdoca/sheet"));
type Schedule = (callback: () => void) => void;

const formTask: Schedule = requireFromAntd("@rc-component/form/lib/hooks/useNotifyWatch").macroTask;
const overflowTask: Schedule = requireFromAntd("@rc-component/overflow/lib/hooks/channelUpdate").default;
const selectTask: (callback: () => void, turns: number) => void =
  requireFromAntd("@rc-component/select/lib/hooks/useOpen").macroTask;
const sheetTask: (callback: () => void) => () => void =
  requireFromSheet("@univerjs/core").requestImmediateMacroTask;

let channels: MessageChannel[];
let closeCalls: ReturnType<typeof vi.spyOn>[];

beforeEach(() => {
  channels = [];
  closeCalls = [];
  vi.stubGlobal("MessageChannel", class extends MessageChannel {
    constructor() {
      super();
      channels.push(this);
      closeCalls.push(vi.spyOn(this.port1, "close"), vi.spyOn(this.port2, "close"));
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const channel of channels) {
    channel.port1.close();
    channel.port2.close();
  }
});

test.each([
  { name: "form notifications", schedule: formTask, turns: 1 },
  { name: "menu overflow updates", schedule: overflowTask, turns: 1 },
  { name: "select updates", schedule: (callback: () => void) => selectTask(callback, 2), turns: 2 },
  { name: "spreadsheet rendering", schedule: sheetTask, turns: 1 },
])("releases one-shot message ports for $name", async ({ schedule, turns }) => {
  let count = 0;
  const completed = new Promise<void>(resolve => {
    schedule(() => {
      count += 1;
      resolve();
    });
  });
  expect(count).toBe(0);
  await completed;
  expect(count).toBe(1);
  expect(channels).toHaveLength(turns);
  for (const close of closeCalls) expect(close).toHaveBeenCalledTimes(1);
});

test("cancels spreadsheet rendering without delivering the callback", async () => {
  const callback = vi.fn();
  const cancel = sheetTask(callback);
  cancel();
  cancel();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(callback).not.toHaveBeenCalled();
  expect(channels).toHaveLength(1);
  for (const close of closeCalls) expect(close).toHaveBeenCalledTimes(1);
});
