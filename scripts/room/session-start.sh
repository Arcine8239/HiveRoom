#!/usr/bin/env bash
# Kept for platforms whose session-start hook still names this file: the room's setup now lives in setup.sh.
exec bash "$(dirname "${BASH_SOURCE[0]}")/setup.sh" "$@"
