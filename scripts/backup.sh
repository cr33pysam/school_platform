#!/usr/bin/env bash
set -euo pipefail

mkdir -p backups

node --input-type=module -e "import Database from 'better-sqlite3'; const db=new Database(process.env.DB_PATH||'data.db'); await db.backup('backups/ck-'+new Date().toISOString().slice(0,10)+'.db');"

find backups -name 'ck-*.db' -mtime +14 -delete
