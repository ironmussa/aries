#!/bin/sh
# Starts SeaweedFS with an S3 gateway and one identity built from the environment.
set -eu
cat > /tmp/s3.json <<EOF
{"identities":[{"name":"lightdash","credentials":[{"accessKey":"$S3_ACCESS_KEY","secretKey":"$S3_SECRET_KEY"}],"actions":["Admin","Read","Write","List","Tagging"]}]}
EOF
exec weed server -dir=/data -s3 -s3.config=/tmp/s3.json -s3.port=8333
