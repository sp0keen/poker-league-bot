const themeQuery = new URLSearchParams(location.search);
const themeColor = document.querySelector('meta[name="theme-color"]');
const classicColor = themeColor.content;
const winterStyle = document.createElement('link');
winterStyle.rel = 'stylesheet';
winterStyle.href = new URL('../css/scoreboard-winter.css', document.currentScript.src).href;
winterStyle.setAttribute('blocking', 'render');

const moscowCalendar = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Moscow', month: 'numeric', day: 'numeric'
});
function isWinterSeason(timestamp) {
  const parts = moscowCalendar.formatToParts(timestamp);
  const month = Number(parts.find(part => part.type === 'month').value);
  const day = Number(parts.find(part => part.type === 'day').value);
  return (month === 12 && day >= 15) || (month === 1 && day <= 15);
}

function updateTheme(timestamp) {
  const winter = themeQuery.has('winter') || (!themeQuery.has('classic') && isWinterSeason(timestamp));
  if (winter === winterStyle.isConnected) return;
  if (winter) document.head.append(winterStyle);
  else winterStyle.remove();
  themeColor.content = winter ? '#051724' : classicColor;
}
updateTheme(Date.now());
