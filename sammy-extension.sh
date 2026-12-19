#!/usr/bin/env sh
exec node "$(dirname "$0")/bin/sammy-extension.mjs" "$@"
