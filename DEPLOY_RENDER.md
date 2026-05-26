# Publicar MOOV en Render

## Que queda listo

- `render.yaml` crea un Web Service de Node y una base PostgreSQL administrada.
- `DATABASE_URL` se toma automaticamente de la base `moov-postgres`.
- `JWT_SECRET` se genera como secreto en Render.
- Los datos ya no dependen del archivo temporal cuando existe `DATABASE_URL`.

## Pasos en Render

1. Sube esta carpeta a un repositorio de GitHub.
2. En Render, crea un nuevo Blueprint y selecciona el repo.
3. Render detectara `render.yaml`.
4. Crea los recursos.
5. Cuando Render pregunte por `ADMIN_PASSWORD`, escribe `12345` si quieres conservar la cuenta inicial solicitada.
6. Al terminar, entra al Web Service y abre la URL publica que Render genera.

La cuenta inicial quedara:

- Usuario: `paulina@moov.local`
- Contrasena: la que configures en `ADMIN_PASSWORD`

## Copias de seguridad

Render Postgres se administra desde el Dashboard de Render. Las restauraciones y backups se revisan en la seccion de la base de datos, normalmente en `Recovery` o `Backups`.

Tambien deje un exportador manual:

```bash
npm run backup
```

Ese comando crea un JSON en `backups/`. En produccion conviene complementar esto con backups externos a S3 cuando ya tengas una cuenta AWS o compatible.
