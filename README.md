# Hydra Hisense

Cliente web para navegadores Hisense VIDAA con servidor Node.js y bot opcional de Telegram.

Para [explorar la API y probar el mando](API.md) basta con la demo local. Incluye un catálogo sintético, una serie con dos episodios y clips de prueba.

```sh
git clone https://github.com/Dasannn/hydra-hisense.git
cd hydra-hisense
npm run demo
```

Abre http://127.0.0.1:8921 con Node.js 22 o posterior. La demo funciona sin instalar paquetes ni configurar el proveedor.

## Arranque local

Para reproducir fuentes reales instala también FFmpeg con ffprobe en el PATH.

- `npm test` ejecuta las pruebas locales.
- `npm run demo` abre el servidor de muestras sintéticas sin credenciales.
- `npm start` inicia el servidor en http://127.0.0.1:8920. El catálogo requiere una sesión propia en `.private/session.json` o una ruta configurada en `HYDRA_SESSION_FILE`.

El servidor web permite acceso sin autenticación. Para usarlo desde la TV, limita el acceso a tu red de confianza. Las unidades de usuario de systemd en `deploy/` suponen una instalación en `~/hydra-hisense` y Node en `~/.local/bin/node`.

## Telegram opcional

`node server/telegram-bot.mjs` lee `.private/telegram.json` con los campos `token`, `ownerId` numérico y `webUrl`. El comando `/renovar` valida el acceso antes de guardar. Recuperar una sesión caducada requiere los datos propios de la misma instalación en `.private/own-activation.json`. Guarda estos archivos solo en el servidor.

## Licencia y créditos

El código de esta adaptación se distribuye bajo MIT. Los componentes externos conservan sus propias licencias.

Adaptado de [XUPER-HYDRA-PORT-WEBOS](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/tree/8987387a1202bb34acfbec21f736ab752693ea5e), con licencia MIT. Consulta [LICENSE](LICENSE) y [THIRD_PARTY.md](THIRD_PARTY.md).
