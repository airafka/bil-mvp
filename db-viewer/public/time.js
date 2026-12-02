const dateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const time = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function stamp(value) {
  return time.format(new Date(value)) + ' МСК';
}

export function cellText(column, value) {
  if (value === null) return 'NULL';
  if (!column.type.startsWith('timestamp') || !value.endsWith('Z')) return value;
  const fraction = value.match(/\.\d+(?=Z$)/)?.[0] || '';
  return dateTime.format(new Date(value)) + fraction + ' МСК';
}
