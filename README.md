# Turnos Bot (Android)

App que busca turnos nuevos en **CEMIC** y **Swiss Medical** en segundo plano y te avisa con una notificación.
Todo corre en tu celular, sin servidores. Credenciales guardadas cifradas en el teléfono.

## Cómo obtener el APK (sin instalar nada en la PC)
1. Creá un repositorio **privado** en GitHub y subí todo el contenido de esta carpeta (incluida `.github/`).
2. Entrá a la pestaña **Actions** → "Build APK" → esperá a que termine (3-6 min).
3. Abrí la corrida terminada y bajá el artefacto **turnos-bot-apk** (zip con `app-debug.apk`).
4. Pasalo al celular e instalalo (hay que permitir "instalar apps de origen desconocido").

(Alternativa: abrir la carpeta con Android Studio y darle Run.)

## Primer uso
1. **Inicio** → "Permitir notificaciones" y "Quitar restricción de batería" (clave en Xiaomi/Samsung/Motorola).
2. **CEMIC** → usuario y contraseña → "Conectar y cargar profesionales" → marcá los médicos → activá el switch.
3. **Swiss Medical** → documento, contraseña y contrato de afiliado → "Guardar y probar" → activá el switch.
4. **Inicio** → activá "Buscar turnos en segundo plano". Podés probar con "Buscar ahora".

## Límites
- Android permite como mínimo un chequeo cada 15 minutos en segundo plano.
- CEMIC: toma la primera prestación de cada profesional. No reserva turnos solo (solo avisa).
- Swiss Medical: prestación y centros son IDs (los de tu script por defecto). El filtro por médico es por texto.
