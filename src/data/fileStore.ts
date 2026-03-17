import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { DataStoreShape } from "../types.js";

const EMPTY_STORE: DataStoreShape = {
  crmRecords: [],
  conversations: [],
  messages: [],
  events: [],
  summaries: [],
};

export class FileStore {
  private readonly filePath: string;
  private cache: DataStoreShape;

  constructor(filePath = config.dataFilePath) {
    this.filePath = path.resolve(filePath);
    this.ensureFile();
    this.cache = this.read();
  }

  getState(): DataStoreShape {
    return this.cache;
  }

  update(mutator: (state: DataStoreShape) => void): DataStoreShape {
    const next = structuredClone(this.cache);
    mutator(next);
    this.cache = next;
    fs.writeFileSync(this.filePath, JSON.stringify(next, null, 2));
    return next;
  }

  private ensureFile(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });

    if (!fs.existsSync(this.filePath)) {
      fs.writeFileSync(this.filePath, JSON.stringify(EMPTY_STORE, null, 2));
    }
  }

  private read(): DataStoreShape {
    const raw = fs.readFileSync(this.filePath, "utf8");
    return raw.trim() ? (JSON.parse(raw) as DataStoreShape) : structuredClone(EMPTY_STORE);
  }
}
