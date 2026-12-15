import { constants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { WorkflowReportHost, WorkflowReportReceipt } from "./workflow-report.js";
const sha = /^[0-9a-f]{64}$/;
const cap = 65536;
function isCode(e: unknown, code: string) {
  return typeof e === "object" && e !== null && "code" in e && e.code === code;
}
async function sync(dir: string) {
  const fd = await open(dir, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    await fd.sync();
  } finally {
    await fd.close();
  }
}
async function read(path: string): Promise<unknown> {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = await fd.stat();
    if (!s.isFile() || s.uid !== process.getuid?.() || s.mode & 0o077 || s.size > cap)
      throw new Error("Unsafe ledger record");
    return JSON.parse(await fd.readFile("utf8")) as unknown;
  } finally {
    await fd.close();
  }
}
async function recover(path: string) {
  try {
    return (await read(path)) as WorkflowReportReceipt;
  } catch (e) {
    if (isCode(e, "ENOENT"))
      throw new Error("Dispatch unresolved; reconcile before retry", { cause: e });
    throw e;
  }
}

export async function createWorkflowReportLedger(
  root: string,
): Promise<Pick<WorkflowReportHost, "runOnce" | "get">> {
  if (!isAbsolute(root) || !process.getuid) throw new Error("Private local ledger path required");
  try {
    await mkdir(root, { mode: 0o700 });
    await sync(dirname(root));
  } catch (e) {
    if (!isCode(e, "EEXIST")) throw e;
  }
  const s = await lstat(root);
  if (
    !s.isDirectory() ||
    s.uid !== process.getuid() ||
    s.mode & 0o077 ||
    (await realpath(root)) !== root
  )
    throw new Error("Unsafe ledger directory");
  async function write(path: string, value: unknown) {
    const content = JSON.stringify(value);
    if (Buffer.byteLength(content) > cap) throw new Error("Oversize ledger record");
    const fd = await open(path, "wx", 0o600);
    try {
      await fd.writeFile(content);
      await fd.sync();
    } finally {
      await fd.close();
    }
    await sync(root);
  }
  const active = new Map<string, { id: string; promise: Promise<WorkflowReportReceipt> }>();
  function paths(key: string, id: string) {
    if (!sha.test(key) || !sha.test(id)) throw new Error("Invalid ledger key");
    return { claim: join(root, key + ".claim"), receipt: join(root, key + ".receipt") };
  }

  return {
    async get(key, id) {
      const p = paths(key, id);
      let claim: unknown;
      try {
        claim = await read(p.claim);
      } catch (e) {
        if (isCode(e, "ENOENT")) return null;
        throw e;
      }
      if (claim !== id) throw new Error("Conflicting report scope");
      return active.get(key)?.promise ?? recover(p.receipt);
    },
    async runOnce(key, id, dispatch) {
      const p = paths(key, id);
      const entry = active.get(key);
      if (entry) {
        if (entry.id !== id) throw new Error("Conflicting report scope");
        return entry.promise;
      }
      const promise = (async () => {
        try {
          await write(p.claim, id);
        } catch (e) {
          if (!isCode(e, "EEXIST")) throw e;
          if ((await read(p.claim)) !== id)
            throw new Error("Conflicting report scope", { cause: e });
          return recover(p.receipt);
        }
        const receipt = await dispatch();
        await write(p.receipt, receipt);
        return receipt;
      })();
      active.set(key, { id, promise });
      try {
        return await promise;
      } finally {
        active.delete(key);
      }
    },
  };
}
