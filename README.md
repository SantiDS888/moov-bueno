# Moov Dance Studio

Sistema base para gestionar un estudio de danza aerea: dashboard, alumnos, clases, instructores, pagos, membresias y reservas.

## Correr el proyecto local

```bash
node server.js
```

Abre `http://localhost:3000`.

La primera pantalla pide crear cuenta. Cada usuario tiene sus propios datos.

## Produccion

Para subirlo a Render revisa [DEPLOY_RENDER.md](./DEPLOY_RENDER.md). El proyecto ya incluye:

- PostgreSQL con `DATABASE_URL`.
- Login con tokens JWT.
- Preferencias visuales por usuario.
- Exportador de backup JSON con `npm run backup`.

## Que incluye

- API REST sin dependencias externas.
- Persistencia local en `data/moov-db.json`.
- Validacion de cupo antes de reservar.
- Descuento automatico de clases disponibles al reservar.
- Restauracion de una clase disponible cuando una reserva se cancela.
- Dashboard con clases del dia, cupos llenos, ingresos del mes y alumnos activos.
- Interfaz web sencilla para operar el sistema.

## Endpoints principales

- `GET /api/dashboard`
- `GET /api/alumnos`
- `POST /api/alumnos`
- `GET /api/instructores`
- `POST /api/instructores`
- `GET /api/clases`
- `POST /api/clases`
- `GET /api/reservas`
- `POST /api/reservas`
- `PATCH /api/reservas/:id`
- `GET /api/pagos`
- `POST /api/pagos`

## Modelo de datos

Las entidades centrales son:

- `alumnos`: nombre, telefono, nivel y estado activo.
- `instructores`: nombre y especialidad.
- `clases`: nombre, tipo, fecha, hora, duracion, instructor y cupo maximo.
- `reservas`: alumno, clase y estado.
- `pagos`: alumno, tipo de membresia, monto y clases disponibles.
