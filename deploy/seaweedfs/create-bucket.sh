#!/bin/sh
# Creates the buckets (space-separated S3_BUCKETS) through the S3 API once the storage answers.
set -u
for bucket in $S3_BUCKETS; do
  ok=""
  for _ in $(seq 1 60); do
    if aws --endpoint-url "$S3_ENDPOINT" s3api head-bucket --bucket "$bucket" 2>/dev/null; then
      echo "bucket $bucket ready"
      ok=1
      break
    fi
    aws --endpoint-url "$S3_ENDPOINT" s3api create-bucket --bucket "$bucket" >/dev/null 2>&1 && echo "bucket $bucket created"
    sleep 2
  done
  [ -n "$ok" ] || { echo "could not create bucket $bucket"; exit 1; }
done
