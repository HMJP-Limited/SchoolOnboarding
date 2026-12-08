# Source from the backup, drill and monitoring scripts.
backup_put(){
  case "$BACKUP_DESTINATION" in
    s3://*) aws s3 cp "$1" "${BACKUP_DESTINATION%/}/$2" --only-show-errors ;;
    *) rclone copyto "$1" "${BACKUP_DESTINATION%/}/$2" ;;
  esac
}
backup_get(){
  case "$BACKUP_DESTINATION" in
    s3://*) aws s3 cp "${BACKUP_DESTINATION%/}/$1" "$2" --only-show-errors ;;
    *) rclone copyto "${BACKUP_DESTINATION%/}/$1" "$2" ;;
  esac
}
