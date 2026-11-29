#!/usr/bin/env bash
set -euo pipefail

container=ncm-demo
image=nextcloud:34-apache
: "${DEMO_URL:?}" "${DEMO_USER:?}" "${DEMO_PASSWORD:?}"

if docker container inspect "$container" >/dev/null 2>&1; then
  [ "$(docker container inspect -f '{{.State.Running}}' "$container")" = true ] || docker start "$container" >/dev/null
else
  docker run -d --name "$container" -p 8080:80 \
    -e SQLITE_DATABASE=nextcloud \
    -e NEXTCLOUD_ADMIN_USER="$DEMO_USER" \
    -e NEXTCLOUD_ADMIN_PASSWORD="$DEMO_PASSWORD" \
    -e NEXTCLOUD_TRUSTED_DOMAINS="localhost 10.0.2.2" \
    "$image" >/dev/null
fi

deadline=$((SECONDS + 240))
until curl -fsS "$DEMO_URL/status.php" 2>/dev/null | grep -q '"installed":true'; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "Nextcloud at $DEMO_URL was not installed after 240 s: docker logs $container" >&2
    exit 1
  fi
  sleep 3
done

docker exec -u www-data "$container" php occ app:list --enabled | grep -q ' calendar:' \
  || docker exec -u www-data "$container" php occ app:install calendar >/dev/null
docker exec -u www-data "$container" php occ config:app:set dav rateLimitCalendarCreation --value=1000 >/dev/null
docker exec -u www-data "$container" php occ config:app:set dav generateBirthdayCalendar --value=no >/dev/null
curl -sS -o /dev/null -u "$DEMO_USER:$DEMO_PASSWORD" -H 'X-NC-CalDAV-No-Trashbin: 1' -X DELETE \
  "$DEMO_URL/remote.php/dav/calendars/$DEMO_USER/contact_birthdays/"
curl -fsS -o /dev/null -u "$DEMO_USER:$DEMO_PASSWORD" -H 'OCS-APIRequest: true' -X PUT \
  --data-urlencode key=displayname --data-urlencode 'value=Alex Morgan' \
  "$DEMO_URL/ocs/v1.php/cloud/users/$DEMO_USER"
echo "Nextcloud ready at $DEMO_URL ($DEMO_USER / $DEMO_PASSWORD)"
