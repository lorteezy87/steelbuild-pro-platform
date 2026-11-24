#!/usr/bin/env node
// List every object in the backup bucket; with an argument, delete that one key first.
//   usage: node scripts/ops/r2-objects.mjs [imports/<name>.sbbk]     env: BACKUP_S3_* (4 vars)
import {
  S3Client,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";
const e = process.env;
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
const del = process.argv[2];
if (del) {
  if (!del.startsWith("imports/")) {
    console.error(
      "refusing to delete outside imports/ (backups rotate themselves)"
    );
    process.exit(1);
  }
  await s3.send(
    new DeleteObjectCommand({ Bucket: e.BACKUP_S3_BUCKET, Key: del })
  );
}
let token;
do {
  const r = await s3.send(
    new ListObjectsV2Command({
      Bucket: e.BACKUP_S3_BUCKET,
      ContinuationToken: token,
    })
  );
  for (const o of r.Contents ?? [])
    console.log(
      o.Key,
      (o.Size / 1048576).toFixed(1) + " MB",
      o.LastModified?.toISOString()
    );
  token = r.IsTruncated ? r.NextContinuationToken : undefined;
} while (token);
