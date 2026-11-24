#!/usr/bin/env node
// Pack a directory (manifest.json + files/, or stairs.json, or export CSVs) into an encrypted SBBK1 archive and
// upload it to the backup bucket under the given key (use imports/<name>.sbbk).
//   usage: node scripts/ops/pack-upload-import.mjs <dir> imports/<name>.sbbk
//   env:   BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY BACKUP_ENCRYPTION_KEY
import { execFileSync } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
const [dir, key] = process.argv.slice(2);
if (!dir || !key?.startsWith("imports/")) {
  console.error("usage: <dir> imports/<name>.sbbk");
  process.exit(1);
}
const e = process.env;
const k = Buffer.from(e.BACKUP_ENCRYPTION_KEY || "", "base64");
if (k.length !== 32) {
  console.error("BACKUP_ENCRYPTION_KEY (32 bytes base64) required");
  process.exit(1);
}
const tgz = execFileSync("tar", ["-cz", "-C", dir, "."], {
  maxBuffer: 1 << 30,
});
const iv = randomBytes(12);
const c = createCipheriv("aes-256-gcm", k, iv);
const body = Buffer.concat([
  Buffer.from("SBBK1"),
  iv,
  c.update(tgz),
  c.final(),
  c.getAuthTag(),
]);
const s3 = new S3Client({
  region: "auto",
  endpoint: e.BACKUP_S3_ENDPOINT,
  forcePathStyle: true,
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
  credentials: {
    accessKeyId: e.BACKUP_S3_ACCESS_KEY_ID,
    secretAccessKey: e.BACKUP_S3_SECRET_ACCESS_KEY,
  },
});
await s3.send(
  new PutObjectCommand({
    Bucket: e.BACKUP_S3_BUCKET,
    Key: key,
    Body: body,
    ContentLength: body.length,
  })
);
console.log("uploaded", key, body.length, "bytes");
