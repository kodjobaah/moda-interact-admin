#!/usr/bin/env bash
# Remove Shopify merchant-owned Moda test data after a full lifecycle rehearsal.
# Default deletion is restricted to disposable dev/test databases. The explicit
# prelaunch mode is for a non-live production infrastructure test ONLY.
# Run from moda-interact-admin, beside package.json.
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

case "${1:---preview}" in
    --preview) mode=preview; prelaunch=false ;;
    --execute) mode=execute; prelaunch=false ;;
    --prelaunch-preview) mode=preview; prelaunch=true ;;
    --prelaunch-rehearse) mode=rehearse; prelaunch=true ;;
    --prelaunch-execute) mode=execute; prelaunch=true ;;
    *) printf 'Usage: %s [--preview|--execute|--prelaunch-preview|--prelaunch-rehearse|--prelaunch-execute] [--shop DOMAIN] [--customers-only [--keep-no-contact-customers]] [--purge-test-marketing-history]\n' "$0" >&2; exit 2 ;;
esac
if (( $# > 0 )); then shift; fi
target_shop=''
customers_only=0
keep_no_contact_customers=0
purge_test_marketing_history=0
while (( $# > 0 )); do
    case "$1" in
        --shop)
            [[ $# -ge 2 && -z "$target_shop" && "$2" =~ ^[a-z0-9][a-z0-9-]*\.myshopify\.com$ ]] || { printf 'Expected one exact Shopify domain after --shop.\n' >&2; exit 2; }
            target_shop="$2"; shift 2 ;;
        --customers-only)
            [[ "$customers_only" == 0 ]] || { printf 'Duplicate customer-only option.\n' >&2; exit 2; }
            customers_only=1; shift ;;
        --keep-no-contact-customers)
            [[ "$keep_no_contact_customers" == 0 ]] || { printf 'Duplicate keep-no-contact option.\n' >&2; exit 2; }
            keep_no_contact_customers=1; shift ;;
        --purge-test-marketing-history)
            [[ "$purge_test_marketing_history" == 0 ]] || { printf 'Duplicate purge option.\n' >&2; exit 2; }
            purge_test_marketing_history=1; shift ;;
        *) printf 'Unexpected argument: %s\n' "$1" >&2; exit 2 ;;
    esac
done
if [[ "$customers_only" == 1 && -z "$target_shop" ]]; then
    printf 'Customer-only reset requires one exact --shop domain.\n' >&2
    exit 2
fi
if [[ "$keep_no_contact_customers" == 1 && "$customers_only" != 1 ]]; then
    printf '%s requires --customers-only.\n' '--keep-no-contact-customers' >&2
    exit 2
fi
if [[ "$purge_test_marketing_history" == 1 && ( "$prelaunch" != true || -z "$target_shop" ) ]]; then
    printf 'Test marketing history purge requires prelaunch mode and one exact --shop domain.\n' >&2
    exit 2
fi
# Keep empty argument arrays portable to the macOS Bash 3.2 shell.
scope_args=()
reset_scope=entire-merchant
if [[ "$customers_only" == 1 ]]; then
    scope_args+=(--customers-only)
    reset_scope=customer-data
fi
if [[ "$keep_no_contact_customers" == 1 ]]; then scope_args+=(--keep-no-contact-customers); fi
if [[ "$purge_test_marketing_history" == 1 ]]; then scope_args+=(--purge-test-marketing-history); fi
preview_args=(--prelaunch-preview)
if [[ -n "$target_shop" ]]; then preview_args+=(--shop "$target_shop"); fi
preview_args+=(${scope_args[@]+"${scope_args[@]}"})

if [[ -z "${DATABASE_URL:-}" ]]; then
    printf 'DATABASE_URL must point to the intended disposable development/test database.\n' >&2
    exit 1
fi
for required_command in psql npm node; do
    if ! command -v "$required_command" >/dev/null 2>&1; then
        printf 'Required command not found: %s\n' "$required_command" >&2
        exit 1
    fi
done
if [[ ! -f package.json ]] || ! grep -q '"admin:delete-merchant-data"' package.json; then
    printf 'Place this script in moda-interact-admin beside package.json (which must define admin:delete-merchant-data).\n' >&2
    exit 1
fi

# Verify the actual database rather than trusting the URL/database name alone.
database_identity="$(psql "$DATABASE_URL" -X -qAt -v ON_ERROR_STOP=1 \
    -c "SELECT current_database() || E'\\t' || COALESCE(inet_server_addr()::text, 'local socket');")"
IFS=$'\t' read -r database_name database_host <<< "$database_identity"
if [[ "$prelaunch" == true ]]; then
    # Never allow this mode on a different production DB without a new review.
    if [[ "$database_name" != moda_interact_postgres_production ]]; then
        printf 'Refused: prelaunch reset is only authorised for the exact reviewed database.\n' >&2
        exit 1
    fi
else
    if [[ ! "$database_name" =~ (^|[_-])(dev|development|test|testing)([_-]|$) ]] || \
       [[ "$database_name" =~ (^|[_-])(prod|production)([_-]|$) ]]; then
        printf 'Refused: database name must explicitly identify a non-production dev/test database: %s\n' "$database_name" >&2
        exit 1
    fi
    for variable in NODE_ENV MODA_ENVIRONMENT DEPLOYMENT_ENVIRONMENT_NAME DEPLOYMENT_ENVIRONMENT RENDER_ENV; do
        value="${!variable:-}"
        value_lower="$(printf '%s' "$value" | LC_ALL=C tr '[:upper:]' '[:lower:]')"
        if [[ "$value_lower" == production || "$value_lower" == prod ]]; then
            printf 'Refused: %s indicates production.\n' "$variable" >&2
            exit 1
        fi
    done
fi

printf 'Mode: %s%s\nDatabase: %s (server: %s)\n' "$mode" \
    "$( [[ "$prelaunch" == true ]] && printf ' (PRELAUNCH)' || true )" "$database_name" "$database_host"
printf 'Scope: Moda database rows for commerce.Shop.platform = SHOPIFY only.\n'
if [[ "$customers_only" == 1 ]]; then
    printf 'Customer data only. The Shopify installation, settings, and billing ledger are preserved.\n'
fi
printf 'WooCommerce shops and shared catalogue/settings will not be selected.\n'
printf 'External Shopify stores, Redis jobs, R2 objects, and provider resources are NOT removed.\n'

woo_before="$(psql "$DATABASE_URL" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c \
    "SELECT \"id\", \"domain\" FROM \"commerce\".\"Shop\" WHERE \"platform\" = 'WOOCOMMERCE' ORDER BY \"id\";" )"
all_shops="$(psql "$DATABASE_URL" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c '
    SELECT shop."domain", shop."id"
    FROM "commerce"."Shop" AS shop
    WHERE shop."platform" = '\''SHOPIFY'\''
    ORDER BY shop."domain", shop."id";
')"
shops="$all_shops"
expected_remaining_shops=''
if [[ -n "$target_shop" ]]; then
    # Filter exact values, not regular expressions or interpolated SQL.
    shops="$(printf '%s\n' "$all_shops" | awk -F '|' -v domain="$target_shop" '$1 == domain')"
    expected_remaining_shops="$(printf '%s\n' "$all_shops" | awk -F '|' -v domain="$target_shop" 'NF && $1 != domain')"
    if [[ "$customers_only" == 1 ]]; then expected_remaining_shops="$all_shops"; fi
    [[ -n "$shops" && "$shops" != *$'\n'* ]] || { printf 'Expected exactly one Shopify merchant matching --shop.\n' >&2; exit 1; }
fi
if [[ -z "$shops" ]]; then
    printf 'No Shopify shops found. Nothing to do.\n'
    exit 0
fi
printf '\nShopify shops targeted:\n%s\n' "$shops"

# Separate production authorisation from the existing dev/test delete path.
flags=(--confirm-test-data --confirm-workers-stopped ${scope_args[@]+"${scope_args[@]}"})
backup_path=''
restore_container=''
backup_partial=''
cleanup() {
    if [[ -n "$restore_container" ]]; then
        docker rm -f "$restore_container" >/dev/null 2>&1 || true
    fi
    if [[ -n "$backup_partial" ]]; then
        rm -f -- "$backup_partial"
    fi
}
trap cleanup EXIT

if [[ "$mode" == execute || "$mode" == rehearse ]]; then
    if [[ ! -r /dev/tty || ! -w /dev/tty ]]; then
        printf 'Deletion requires an interactive terminal.\n' >&2
        exit 1
    fi
    if [[ "$mode" == rehearse ]]; then
        printf '\nREHEARSAL ONLY: production is read for backup; deletion runs only in the local restored copy.\n'
    else
        printf '\nDESTRUCTIVE: Stop ALL API, Shopify, Admin, Background, Commerce and messaging/queue writers first.\n'
    fi
    printf 'No external Shopify subscription, Redis job or R2 object is automatically removed.\n'
    if [[ "$prelaunch" == true ]]; then
        printf 'PRE-LAUNCH ONLY: the deletion scope is the Shopify TEST merchants listed above.\n'
        read -r -p 'Type PRELAUNCH-TEST-ONLY (never use after launch): ' answer </dev/tty
        [[ "$answer" == PRELAUNCH-TEST-ONLY ]] || { printf 'Cancelled.\n'; exit 0; }
    fi
    read -r -p 'Type the exact database name to continue: ' answer </dev/tty
    [[ "$answer" == "$database_name" ]] || { printf 'Cancelled.\n'; exit 0; }
    read -r -p 'Type STOPPED after stopping all relevant processes and queue workers: ' answer </dev/tty
    [[ "$answer" == STOPPED ]] || { printf 'Cancelled.\n'; exit 0; }
    if [[ "$mode" == rehearse ]]; then
        read -r -p 'Type REHEARSE-ONLY to authorize deletion in the disposable copy: ' answer </dev/tty
        [[ "$answer" == REHEARSE-ONLY ]] || { printf 'Cancelled.\n'; exit 0; }
    elif [[ "$customers_only" == 1 ]]; then
        read -r -p 'Type DELETE-TEST-CUSTOMERS to authorize the selected customer data reset: ' answer </dev/tty
        [[ "$answer" == DELETE-TEST-CUSTOMERS ]] || { printf 'Cancelled.\n'; exit 0; }
    elif [[ -n "$target_shop" ]]; then
        read -r -p 'Type DELETE-SELECTED-SHOPIFY to authorize the selected merchant cleanup: ' answer </dev/tty
        [[ "$answer" == DELETE-SELECTED-SHOPIFY ]] || { printf 'Cancelled.\n'; exit 0; }
    else
        read -r -p 'Type DELETE-ALL-SHOPIFY to authorize this Shopify-only cleanup: ' answer </dev/tty
        [[ "$answer" == DELETE-ALL-SHOPIFY ]] || { printf 'Cancelled.\n'; exit 0; }
    fi
    if [[ "$purge_test_marketing_history" == 1 ]]; then
        printf 'TEST ONLY: local 131049 history will be deleted, not archived. This does not clear Meta restrictions.\n'
        read -r -p 'Type PURGE-TEST-MARKETING-HISTORY to confirm exclusively disposable test history: ' answer </dev/tty
        [[ "$answer" == PURGE-TEST-MARKETING-HISTORY ]] || { printf 'Cancelled.\n'; exit 0; }
    fi

    url_hostname="$(node -e 'const url = new URL(process.env.DATABASE_URL); if (!["postgres:", "postgresql:"].includes(url.protocol)) process.exit(2); process.stdout.write(url.hostname)')"
    if [[ "$prelaunch" == true ]]; then
        if [[ "$mode" == execute ]]; then
            read -r -p 'Type EXTERNAL-STATE-REVIEWED after reviewing Shopify subscriptions, scoped Redis jobs and R2 assets: ' answer </dev/tty
            [[ "$answer" == EXTERNAL-STATE-REVIEWED ]] || { printf 'Cancelled.\n'; exit 0; }
        fi
        # Preflight every merchant BEFORE any deletion; malformed inventories
        # and missing tables must not cause a partial production reset.
        printf 'Running read-only prelaunch preview of selected Shopify merchants...\n'
        require_safe=0
        [[ "$mode" == execute || "$purge_test_marketing_history" == 1 ]] && require_safe=1
        MODA_PRELAUNCH_REQUIRE_SAFE="$require_safe" bash "$0" "${preview_args[@]}" || { printf 'Preview failed or unresolved safety blockers remain; no deletion performed.\n' >&2; exit 1; }
        # Never back up a live database while writers are still active. Colima
        # or another Docker-compatible local engine is used ONLY for restoring
        # a disposable copy with a randomly assigned loopback-only port.
        for required_command in pg_dump pg_restore docker shasum; do
            command -v "$required_command" >/dev/null 2>&1 || { printf 'Missing %s; refusing deletion.\n' "$required_command" >&2; exit 1; }
        done
        docker info >/dev/null 2>&1 || { printf 'Colima/Docker is unavailable; refusing deletion.\n' >&2; exit 1; }
        umask 077
        backup_dir="$HOME/moda-backups"
        mkdir -p -- "$backup_dir"
        chmod 700 "$backup_dir"
        backup_path="$backup_dir/moda-production-$(date +%Y%m%d-%H%M%S)-$$.dump"
        backup_partial="$backup_path.partial"
        printf '\nCreating FULL PostgreSQL database backup at %s\n' "$backup_path"
        pg_dump "$DATABASE_URL" --format=custom --file="$backup_partial"
        [[ -s "$backup_partial" ]] || { printf 'Empty backup; refusing deletion.\n' >&2; exit 1; }
        pg_restore --list "$backup_partial" >/dev/null
        mv -- "$backup_partial" "$backup_path"
        backup_partial=''
        shasum -a 256 "$backup_path" > "$backup_path.sha256"
        # A readable archive alone does not prove restore. Actually restore it
        # into an isolated ephemeral PostgreSQL with matching major version.
        pg_version="$(psql "$DATABASE_URL" -X -qAt -v ON_ERROR_STOP=1 -c 'SHOW server_version_num;')"
        [[ "$pg_version" =~ ^[0-9]+$ ]] || { printf 'Could not determine PostgreSQL major version.\n' >&2; exit 1; }
        pg_major=$((pg_version / 10000))
        restore_image="pgvector/pgvector:pg${pg_major}"
        restore_container="moda-prelaunch-restore-$$"
        # Use a unique password and publish ONLY on IPv4 loopback so the same
        # local Prisma CLI can perform a real deletion against the restored copy.
        # No provider/Redis clients are invoked by the deletion CLI.
        restore_password="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
        restore_db=moda_reset_rehearsal_test
        printf 'Restoring into disposable %s (password-protected loopback-only connection)...\n' "$restore_image"
        docker run -d --rm --network bridge --publish 127.0.0.1::5432 --name "$restore_container" \
            -e POSTGRES_PASSWORD="$restore_password" -e POSTGRES_DB="$restore_db" "$restore_image" >/dev/null
        restore_endpoint="$(docker port "$restore_container" 5432/tcp)"
        [[ "$restore_endpoint" =~ ^127\.0\.0\.1:([0-9]+)$ ]] || { printf 'Unexpected restore port binding; no deletion performed.\n' >&2; exit 1; }
        restore_port="${BASH_REMATCH[1]}"
        restore_url="postgresql://postgres:$restore_password@127.0.0.1:$restore_port/$restore_db"
        ready=false
        for _ in $(seq 1 120); do
            if [[ "$(PGCONNECT_TIMEOUT=2 psql "$restore_url" -X -qAt -v ON_ERROR_STOP=1 -c 'SELECT current_database();' 2>/dev/null || true)" == "$restore_db" ]]; then
                ready=true; break
            fi
            sleep 1
        done
        [[ "$ready" == true ]] || { printf 'Restore PostgreSQL did not become ready. No deletion performed.\n' >&2; exit 1; }
        docker cp "$backup_path" "$restore_container:/tmp/prelaunch.dump" >/dev/null
        docker exec "$restore_container" pg_restore --exit-on-error --no-owner \
            --no-acl -U postgres -d "$restore_db" /tmp/prelaunch.dump
        restored_shops="$(psql "$restore_url" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c '
            SELECT "domain", "id" FROM commerce."Shop" WHERE "platform" = '\''SHOPIFY'\'' ORDER BY "domain", "id";
        ')"
        [[ "$restored_shops" == "$all_shops" ]] || { printf 'Restored Shopify inventory differs from preview; refusing deletion.\n' >&2; exit 1; }
        restored_woo="$(psql "$restore_url" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c "SELECT \"id\", \"domain\" FROM commerce.\"Shop\" WHERE \"platform\" = 'WOOCOMMERCE' ORDER BY \"id\";")"
        [[ "$restored_woo" == "$woo_before" ]] || { printf 'Restored WooCommerce inventory differs from preview.\n' >&2; exit 1; }
        copy_only=0
        [[ "$mode" == rehearse ]] && copy_only=1
        while IFS='|' read -r rehearsal_domain rehearsal_id; do
            [[ -n "$rehearsal_domain" && -n "$rehearsal_id" ]] || continue
            printf 'Rehearsing exact merchant deletion in restored database: %s\n' "$rehearsal_domain"
            # Flags are authorised ONLY for the disposable copy. The live
            # execution still requires the existing interactive confirmations.
            DATABASE_URL="$restore_url" NODE_ENV=development MODA_ENVIRONMENT='' \
                DEPLOYMENT_ENVIRONMENT_NAME='' DEPLOYMENT_ENVIRONMENT='' RENDER_ENV='' \
                MODA_PRELAUNCH_RESET_AUTHORIZATION='' MODA_PRELAUNCH_REHEARSAL=1 \
                MODA_PRELAUNCH_REHEARSAL_ONLY="$copy_only" MODA_PRELAUNCH_REQUIRE_SAFE=0 \
                npm run --silent admin:delete-merchant-data -- delete --shop "$rehearsal_id" \
                  --confirm-shop "$rehearsal_domain" "${flags[@]}" \
                  --external-assets-handled --confirm-immutable-prompt-purge \
                  --confirm-immutable-audit-purge --confirm-immutable-consent-purge
        done <<< "$shops"
        remaining_copy="$(psql "$restore_url" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c 'SELECT "domain", "id" FROM commerce."Shop" WHERE "platform" = '\''SHOPIFY'\'' ORDER BY "domain", "id";')"
        woo_after_copy="$(psql "$restore_url" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c "SELECT \"id\", \"domain\" FROM commerce.\"Shop\" WHERE \"platform\"='WOOCOMMERCE' ORDER BY \"id\";")"
        [[ "$remaining_copy" == "$expected_remaining_shops" && "$woo_after_copy" == "$woo_before" ]] || { printf 'Rehearsal postconditions failed. No production deletion performed.\n' >&2; exit 1; }
        docker rm -f "$restore_container" >/dev/null
        restore_container=''
        unset restore_url restore_password
        shasum -a 256 -c "$backup_path.sha256"
        printf 'Verified full restore AND actual Shopify deletion in disposable PostgreSQL; backup: %s\n' "$backup_path"
        if [[ "$mode" == rehearse ]]; then
            printf 'Rehearsal only: production database unchanged. No live deletion authorization was generated.\n'
            exit 0
        fi
        # Record a private manifest only after every live-scope rehearsal
        # passed the same safety checks and committed its deletion.
        BACKUP_PATH="$backup_path" TARGET_SHOPS="$shops" PURGE_TEST_MARKETING_HISTORY="$purge_test_marketing_history" \
            CUSTOMERS_ONLY="$customers_only" KEEP_NO_CONTACT_CUSTOMERS="$keep_no_contact_customers" node --input-type=module -e '
          import { writeRehearsalManifest } from "./scripts/prelaunch-reset-verification.mjs";
          const shops = process.env.TARGET_SHOPS.split("\n").map(line => {
            const [domain, id] = line.split("|"); return { id, domain };
          });
          await writeRehearsalManifest(
            process.env.BACKUP_PATH, shops, process.env.PURGE_TEST_MARKETING_HISTORY === "1",
            process.env.CUSTOMERS_ONLY === "1", process.env.KEEP_NO_CONTACT_CUSTOMERS === "1",
          );
        '
        shops_now="$(psql "$DATABASE_URL" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c '
            SELECT shop."domain", shop."id"
            FROM "commerce"."Shop" AS shop
            WHERE shop."platform" = '\''SHOPIFY'\''
            ORDER BY shop."domain", shop."id";
        ')"
        [[ "$shops_now" == "$all_shops" ]] || { printf 'Shopify shop inventory changed since preview; no deletion performed.\n' >&2; exit 1; }
        flags+=(--prelaunch-production-reset --confirm-database "$database_name" --backup-file "$backup_path")
    else
        case "$url_hostname" in
            localhost|127.0.0.1|'[::1]') ;;
            *)
                read -r -p 'Remote DB detected. Type REMOTE-DEV-ONLY if verified non-production: ' answer </dev/tty
                [[ "$answer" == REMOTE-DEV-ONLY ]] || { printf 'Cancelled.\n'; exit 0; }
                flags+=(--allow-remote-development-db)
                ;;
        esac
    fi
fi

deleted_count=0
skipped_count=0
failed_count=0
preview_count=0
while IFS='|' read -r domain shop_id; do
    [[ -n "$domain" && -n "$shop_id" ]] || continue
    printf '\n------------------------------------------------------------\nShopify: %s\nShop ID: %s\n' "$domain" "$shop_id"

    reset_check=0
    [[ "$prelaunch" == true ]] && reset_check=1
    status_args=(status --shop "$domain" ${scope_args[@]+"${scope_args[@]}"})
    if ! preview="$(MODA_PRELAUNCH_RESET_CHECK="$reset_check" npm run --silent admin:delete-merchant-data -- "${status_args[@]}" 2>&1)"; then
        printf '%s\nPreview failed for %s; skipped.\n' "$preview" "$domain" >&2
        failed_count=$((failed_count + 1))
        [[ "$prelaunch" == true && "$mode" == execute ]] && break
        continue
    fi
    printf '%s\n' "$preview"

    # Fail closed if the preview no longer identifies the exact Shopify row, or
    # if deletion-risk counts are missing or invalid.
    if ! inventory_fields="$(PREVIEW_DOMAIN="$domain" PREVIEW_SHOP_ID="$shop_id" PREVIEW_SCOPE="$reset_scope" node -e '
      const fs = require("node:fs");
      const report = JSON.parse(fs.readFileSync(0, "utf8"));
      if (report.action !== "status" || report.shop?.platform !== "SHOPIFY" ||
          report.shop.domain !== process.env.PREVIEW_DOMAIN ||
          report.shop.id !== process.env.PREVIEW_SHOP_ID || report.scope !== process.env.PREVIEW_SCOPE) {
        throw new Error("Shop identity, platform or reset scope does not match Shopify preview");
      }
      const keys = ["merchantKnowledgeUploadedAssets", "commerceAgentPrompts",
        "commerceAuditEvents", "commerceExternalConnectionAudits", "whatsAppConsentEvidence"];
      const counts = keys.map(key => {
        if (report.scope === "customer-data" && key !== "whatsAppConsentEvidence") return 0;
        const count = report.inventory?.[key];
        if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Invalid inventory count: ${key}`);
        return count;
      });
      process.stdout.write(counts.join(" "));
    ' <<< "$preview")"; then
        printf 'Preview data invalid for %s; skipped.\n' "$domain" >&2
        failed_count=$((failed_count + 1))
        [[ "$prelaunch" == true && "$mode" == execute ]] && break
        continue
    fi
    read -r asset_count prompt_count audit_count external_audit_count consent_count <<< "$inventory_fields"
    preview_count=$((preview_count + 1))
    [[ "$mode" == execute ]] || continue

    shop_flags=("${flags[@]}")
    if (( asset_count > 0 )); then
        read -r -p "Shop has $asset_count uploaded R2 assets. Type ASSETS-HANDLED after handling them: " answer </dev/tty
        [[ "$answer" == ASSETS-HANDLED ]] || { printf 'Skipped %s.\n' "$domain"; skipped_count=$((skipped_count + 1)); continue; }
        shop_flags+=(--external-assets-handled)
    fi
    if (( prompt_count > 0 )); then
        read -r -p "Shop has $prompt_count immutable prompts. Type PURGE-PROMPTS: " answer </dev/tty
        [[ "$answer" == PURGE-PROMPTS ]] || { printf 'Skipped %s.\n' "$domain"; skipped_count=$((skipped_count + 1)); continue; }
        shop_flags+=(--confirm-immutable-prompt-purge)
    fi
    if (( audit_count > 0 || external_audit_count > 0 )); then
        read -r -p 'Shop has immutable commerce audit records. Type PURGE-AUDIT: ' answer </dev/tty
        [[ "$answer" == PURGE-AUDIT ]] || { printf 'Skipped %s.\n' "$domain"; skipped_count=$((skipped_count + 1)); continue; }
        shop_flags+=(--confirm-immutable-audit-purge)
    fi
    read -r -p "Consent evidence count: $consent_count. Type PURGE-CONSENT to authorize its removal: " answer </dev/tty
    [[ "$answer" == PURGE-CONSENT ]] || { printf 'Skipped %s.\n' "$domain"; skipped_count=$((skipped_count + 1)); continue; }
    shop_flags+=(--confirm-immutable-consent-purge)

    read -r -p "Type exact Shopify shop domain ($domain) to confirm the reset: " answer </dev/tty
    [[ "$answer" == "$domain" ]] || { printf 'Skipped %s.\n' "$domain"; skipped_count=$((skipped_count + 1)); continue; }

    if [[ "$prelaunch" == true ]]; then
        # Never let an unsupervised CLI invocation inherit this authorisation.
        export MODA_PRELAUNCH_RESET_AUTHORIZATION='PRELAUNCH_TEST_DATA_ONLY'
    fi
    if npm run admin:delete-merchant-data -- delete --shop "$domain" --confirm-shop "$domain" "${shop_flags[@]}"; then
        unset MODA_PRELAUNCH_RESET_AUTHORIZATION || true
        printf 'Deleted Moda database records for %s.\n' "$domain"
        deleted_count=$((deleted_count + 1))
    else
        unset MODA_PRELAUNCH_RESET_AUTHORIZATION || true
        printf 'Deletion failed for %s; per-shop database transaction should have rolled back.\n' "$domain" >&2
        failed_count=$((failed_count + 1))
        # Production deletion is per-shop transactional, not globally atomic.
        # Stop on first failure so no additional merchant is affected.
        [[ "$prelaunch" == true ]] && break
    fi
done <<< "$shops"

printf '\nFinished. Previewed: %d; deleted: %d; skipped: %d; failed: %d.\n' \
    "$preview_count" "$deleted_count" "$skipped_count" "$failed_count"
if [[ "$mode" == execute ]]; then
    woo_after="$(psql "$DATABASE_URL" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c \
        "SELECT \"id\", \"domain\" FROM \"commerce\".\"Shop\" WHERE \"platform\" = 'WOOCOMMERCE' ORDER BY \"id\";" )"
    if [[ "$woo_before" != "$woo_after" ]]; then
        printf 'CRITICAL: WooCommerce shop identities differ from the pre-reset snapshot. Investigate immediately.\n' >&2
        exit 1
    fi
    if [[ "$prelaunch" == true ]]; then
        remaining="$(psql "$DATABASE_URL" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c \
            'SELECT "domain", "id" FROM commerce."Shop" WHERE "platform" = '\''SHOPIFY'\'' ORDER BY "domain", "id";')"
        printf 'Shopify merchant identities remaining in Moda DB:\n%s\n' "$remaining"
        printf 'Backup: %s (sha256 and rehearsal manifest adjacent)\n' "$backup_path"
        printf 'External Shopify/Meta subscriptions, Redis and R2 remain operator-owned follow-up checks.\n'
        [[ "$remaining" == "$expected_remaining_shops" ]] || exit 1
    elif [[ "$customers_only" == 1 ]]; then
        remaining="$(psql "$DATABASE_URL" -X -qAt -F '|' -v ON_ERROR_STOP=1 -c \
            'SELECT "domain", "id" FROM commerce."Shop" WHERE "platform" = '\''SHOPIFY'\'' ORDER BY "domain", "id";')"
        [[ "$remaining" == "$expected_remaining_shops" ]] || { printf 'Shopify merchant identities changed during customer reset.\n' >&2; exit 1; }
    fi
fi
(( failed_count == 0 && skipped_count == 0 ))
