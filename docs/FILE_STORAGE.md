# Where uploaded files live

Drawings, photos, documents, models, receipts and logos are "uploaded files". On a shared-hosting
server they live in one of two places.

| Setting              | Files live                                                  | Use it when                                                 |
| -------------------- | ----------------------------------------------------------- | ----------------------------------------------------------- |
| `FILES_S3_*` not set | On the server's disk volume, one folder per company         | One app process (today's pilot)                             |
| `FILES_S3_*` set     | In an S3-compatible bucket, under `companies/<company id>/` | More than one app process, or to stop depending on one disk |

Nothing about who may see a file changes. Every download still goes through the app, which checks the
person's access in the company's database before it reads the bytes. The bucket is private; the app
never hands out a link to it.

## Turning object storage on

1. Create a **new, private** bucket (Cloudflare R2: `steelbuild-files`). It must not be the backup
   bucket; the server refuses to start if the two names match.
2. Create an access key limited to that bucket, with read and write.
3. On the web service set `FILES_S3_ENDPOINT`, `FILES_S3_BUCKET`, `FILES_S3_ACCESS_KEY_ID` and
   `FILES_S3_SECRET_ACCESS_KEY`, and deploy. The start-up log shows
   `{"event":"file_storage","mode":"bucket"}`.
4. Copy the existing files across, from the service console:

   ```
   node dist/control.js files-to-bucket
   node dist/control.js files
   ```

   The first command copies every company's disk files into the bucket and can be run again at any
   time; it skips what is already there, changes nothing on disk, and reports any file whose size
   differs instead of replacing it. The second shows how many files each company has in the bucket.

From step 3 on, new uploads go to the bucket. A file that is not in the bucket yet is read from disk,
so nothing disappears between steps 3 and 4, and there is no window in which uploads must stop.

## What still uses the disk

- **Backups.** Before each company's daily archive is built, files that exist only in the bucket are
  downloaded into the company's disk folder, so the archive holds everything. After the first pass
  that is only each day's new files. The disk folder therefore stays a full copy on the instance that
  runs backups.
- **Restores.** `import-backup` puts a restored company's files on disk. They are served from there
  straight away; run `files-to-bucket <company>` afterwards to copy them up.
- **The registry key** and other private server files.

## Going back

Remove the four settings and deploy. Files uploaded while object storage was on are in the bucket and
on the backup instance's disk after its next backup; run a backup first (`node dist/control.js backup`)
so the disk copy is complete before switching back.

## Limits to know

- A file is held in memory while it is uploaded to the bucket, as it already is on the way in.
- The assistant reads a file's text from wherever the file is; files over 80 MB are not read.
- Deleting a company does not remove its bucket prefix. Remove `companies/<company id>/` by hand when
  a company's data is to be destroyed.
