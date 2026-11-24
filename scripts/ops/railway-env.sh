# Source this to load the backup/R2 variables from Railway into the current shell without printing them.
#   . scripts/ops/railway-env.sh      (requires `railway login` + `railway link` to steelbuild-pro / production)
eval "$(railway variables --service web --json | python3 -c "
import json,sys,shlex;v=json.load(sys.stdin)
for k in ['BACKUP_S3_ENDPOINT','BACKUP_S3_BUCKET','BACKUP_S3_ACCESS_KEY_ID','BACKUP_S3_SECRET_ACCESS_KEY','BACKUP_ENCRYPTION_KEY']: print('export %s=%s'%(k,shlex.quote(v[k])))
")"
