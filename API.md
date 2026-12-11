# Explorar Hydra en local

Ejecuta `npm run demo` y abre http://127.0.0.1:8921. En la pestaña Red del navegador, filtra por `/api/` y busca «serie». Abre la ficha y selecciona el primer episodio para ver las peticiones. La demo usa [un proveedor simulado](tests/fixture.mjs) y no necesita acceso al catálogo externo.

## Contrato HTTP

Las solicitudes POST llevan `Content-Type: application/json`. Los identificadores son cadenas. Usa los que devuelve el servidor.

| Ruta | Ejemplo de cuerpo | Resultado |
| --- | --- | --- |
| GET /api/status | Sin cuerpo | Modo demo, estado de conexión y espacio libre |
| POST /api/home | `{"root":"series","page":1}` | Títulos agrupables por `row` |
| POST /api/search | `{"query":"serie","page":1}` | `items`, `page` y `more` |
| POST /api/detail | `{"id":"series"}` | `item`, `seasons` y `episodes` en orden numérico |
| POST /api/resolve | `{"id":"ep-1","series":"series"}` | URL local temporal, formato, duración y pistas disponibles |

En una segunda terminal puedes recorrer una serie con Node.js 22. Este ejemplo funciona en PowerShell y Bash.

```sh
node --input-type=module -e '
const base = "http://127.0.0.1:8921/api/";
async function post(route, body) {
  const res = await fetch(base + route, {
    method: "POST", headers: {"Content-Type":"application/json"},
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
const {items} = await post("search", {query:"serie"});
const {seasons} = await post("detail", {id:items[0].id});
const series = seasons[0].id;
const {episodes} = await post("detail", {id:series});
const video = await post("resolve", {id:episodes[0].id, series});
console.log(items[0].title, episodes.length, video.hls, video.duration);
'
```

La salida esperada es `Prueba de serie 2 true 12`. Para una película basta con enviar su `id` a `resolve`. Las categorías son `movies`, `series`, `anime` y `kids`. La demo comparte las muestras entre categorías. La paginación comienza en 1 y la búsqueda admite hasta 120 caracteres. Los errores devuelven un estado HTTP de error y un campo `error`, por ejemplo `INVALID_QUERY` si el texto está vacío.

## Del catálogo al reproductor

El [servidor](server/app.mjs) valida las consultas y normaliza los resultados. En modo real, el [adaptador](server/upstream/catalog.cjs) traduce la búsqueda a `v3/searchByName` y las fichas a `v4/getItemData`. Una temporada puede tener su propio identificador. Vuelve a pedir su ficha antes de elegir episodio.

Para cambiar de calidad usa el índice de `qualities` como `trackIndex`. Si hay `audios`, envía su índice como `audio` y la posición en segundos como `offset` al volver a resolver. La demo simula las pistas. En HLS el reproductor gestiona los saltos. Las rutas locales de vídeo y subtítulos pueden caducar, así que conserva los identificadores del catálogo en lugar de las URLs.

El modo real usa una sesión autorizada de la instalación local. El repositorio no incluye cuentas, claves ni contenido del proveedor. Para implementar otro origen, consulta los cuatro métodos de la demo y la inyección de `provider` en `createApp`.

## Prueba independiente en VIDAA

Para aislar el navegador del servidor y del catálogo, sirve únicamente las muestras en una red de confianza. Desde la raíz del proyecto, con Python 3, ejecuta

```sh
python -m http.server 8922 --directory tests/fixtures
```

Abre `http://IP-DEL-EQUIPO:8922/` en la TV. Con las flechas y OK prueba MP4 y HLS nativo, confirma el tono, pausa y avanza cinco segundos. El informe se genera en el navegador. Si lo compartes, revisa los datos del navegador y la pantalla que contiene. Detén el servidor con Ctrl+C.

En la Hisense probada funcionaron imagen y sonido con H.264/AAC a 720p y HLS nativo, incluida la pausa y el avance. El soporte declarado por el navegador por sí solo no garantiza reproducción. La prueba separada permite comprobar cada modelo antes de investigar problemas del catálogo.
