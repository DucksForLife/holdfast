// The hub's connection to one desk, in a hidden frame on the business's origin.

export class NoReply extends Error {
  constructor(label, verb) {
    super(`${label} did not answer "${verb}" in time.`);
    this.name = "NoReply";
  }
}

export class DeskClient {
  /** @param provider {id, label, origin, desk}: desk is the desk page's full URL. */
  constructor(provider, { timeoutMs = 4000, doc = globalThis.document } = {}) {
    Object.assign(this, { id: provider.id, label: provider.label, origin: provider.origin, url: provider.desk });
    /** The address people see: the folder that holds the desk page. */
    this.site = new URL(".", provider.desk).href;
    this.timeoutMs = timeoutMs;
    this.doc = doc;
    this.waiting = new Map();
    this.next = 1;
  }

  /** Open the frame once. A failed try can be made again. */
  connect() {
    this.ready ??= this.open().catch((error) => {
      this.close();
      throw error;
    });
    return this.ready;
  }

  open() {
    return new Promise((resolve, reject) => {
      const frame = this.doc.createElement("iframe");
      frame.hidden = true;
      frame.title = `${this.label} hold desk`;
      frame.src = this.url;
      this.frame = frame;
      const timer = setTimeout(() => reject(new NoReply(this.label, "hello")), this.timeoutMs * 2);
      frame.addEventListener("load", () => {
        const { port1, port2 } = new MessageChannel();
        this.port = port1;
        port1.onmessage = ({ data }) => {
          if (data?.type === "holdfast:ready") {
            clearTimeout(timer);
            resolve(this);
            return;
          }
          this.waiting.get(data?.id)?.(data.result);
        };
        // The exact target origin: if the frame was redirected elsewhere, nothing is sent.
        frame.contentWindow.postMessage({ type: "holdfast:hello" }, this.origin, [port2]);
      });
      this.doc.body.append(frame);
    });
  }

  /** Send one verb. No answer in time throws NoReply, which never means "it failed". */
  async call(verb, args = {}) {
    await this.connect();
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new NoReply(this.label, verb));
      }, this.timeoutMs);
      this.waiting.set(id, (result) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(result);
      });
      this.port.postMessage({ id, verb, args });
    });
  }

  close() {
    this.frame?.remove();
    this.port?.close();
    this.ready = undefined;
  }
}
