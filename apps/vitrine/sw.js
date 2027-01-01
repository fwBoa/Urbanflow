// L'app a d'abord été servie à cette adresse : chez qui l'y avait ouverte, son
// service worker est encore là. Celui-ci prend sa place, vide ses copies et s'efface.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const nom of await caches.keys()) await caches.delete(nom);
  await self.registration.unregister();
  for (const page of await self.clients.matchAll({ type: 'window' })) page.navigate(page.url);
})()));
