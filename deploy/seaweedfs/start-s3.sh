#!/bin/sh
# Starts SeaweedFS with an S3 gateway and one identity built from the environment.
set -eu
# Each bucket is a SeaweedFS collection with its own volumes, and each volume file takes its
# full size on disk as soon as it is created. Keep them small (64 MB; seven are created per
# bucket) and cap their number (40 x 64 MB = 2.5 GB), so a 5 GB disk never fills up.
cat > /tmp/s3.json <<EOF
{"identities":[{"name":"lightdash","credentials":[{"accessKey":"$S3_ACCESS_KEY","secretKey":"$S3_SECRET_KEY"}],"actions":["Admin","Read","Write","List","Tagging"]}]}
EOF
exec weed server -dir=/data -volume.max=40 -master.volumeSizeLimitMB=64 -s3 -s3.config=/tmp/s3.json -s3.port=8333
