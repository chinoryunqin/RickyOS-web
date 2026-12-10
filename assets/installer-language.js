const current = new URL(window.location.href);
const switcher = document.querySelector('.site-language');
const target = new URL(switcher.href);

for (const name of ['demo', 'device']) {
  const value = current.searchParams.get(name);
  if (value !== null) target.searchParams.set(name, value);
}

target.hash = current.hash;
switcher.href = target.href;

current.hash = 'install';
document.querySelector('.skip').href = current.href;
