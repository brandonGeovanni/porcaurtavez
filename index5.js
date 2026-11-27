const { createApp } = Vue;

const CLAVE_MIGRACION = "sistemaTurnosDatosMigrados";

function cargarDatosLocales() {
    try {
        return {
            alumnos: JSON.parse(localStorage.getItem("alumnos") || "[]"),
            asistencias: JSON.parse(localStorage.getItem("asistencias") || "[]")
        };
    } catch (error) {
        console.error("No se pudieron leer los datos locales anteriores:", error);
        return { alumnos: [], asistencias: [] };
    }
}

function migracionRealizada() {
    try {
        return localStorage.getItem(CLAVE_MIGRACION) === "true";
    } catch {
        return false;
    }
}

function marcarMigracionRealizada() {
    try {
        localStorage.setItem(CLAVE_MIGRACION, "true");
    } catch (error) {
        console.error("No se pudo guardar el estado de migración local:", error);
    }
}

createApp({
    data() {
        return {
            alumnos: [],
            asistencias: [],
            versionDatos: 0,
            nombre: "",
            grupo: "",
            alumnoSeleccionado: "",
            mensaje: "",
            estadoSincronizacion: "Conectando al servidor...",
            errorSincronizacion: false,
            scanner: null,
            iniciandoEscaner: false,
            sincronizando: false,
            intervaloSincronizacion: null
        };
    },

    mounted() {
        this.sincronizarDatos();
        this.intervaloSincronizacion = setInterval(
            () => this.sincronizarDatos(),
            3000
        );
    },

    beforeUnmount() {
        clearInterval(this.intervaloSincronizacion);
    },

    methods: {
        aplicarDatos(datos) {
            if (
                !datos ||
                !Array.isArray(datos.alumnos) ||
                !Array.isArray(datos.asistencias)
            ) {
                throw new Error("El servidor devolvió datos JSON con un formato inválido.");
            }

            const version = Number(datos.version) || 0;
            if (version < this.versionDatos) {
                return;
            }

            this.versionDatos = version;
            this.alumnos = datos.alumnos.map(alumno => ({
                ...alumno,
                grupo: alumno.grupo || "Sin grupo"
            }));
            this.asistencias = datos.asistencias.map(asistencia => ({
                ...asistencia,
                atendido: asistencia.atendido === true
            }));
        },

        async sincronizarDatos() {
            if (this.sincronizando) {
                return;
            }

            this.sincronizando = true;

            try {
                const respuesta = await fetch("/api/data", { cache: "no-store" });
                const resultado = await respuesta.json();

                if (!respuesta.ok) {
                    throw new Error(resultado.error || "No se pudieron cargar los datos.");
                }

                let datos = resultado.data;
                const servidorVacio =
                    datos &&
                    Number(datos.version) === 0 &&
                    datos.alumnos.length === 0 &&
                    datos.asistencias.length === 0;

                if (servidorVacio && !migracionRealizada()) {
                    const datosLocales = cargarDatosLocales();

                    if (datosLocales.alumnos.length || datosLocales.asistencias.length) {
                        const respuestaMigracion = await fetch("/api/migrate", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(datosLocales)
                        });
                        const resultadoMigracion = await respuestaMigracion.json();

                        if (!respuestaMigracion.ok) {
                            throw new Error(
                                resultadoMigracion.error || "No se pudieron importar los datos anteriores."
                            );
                        }

                        datos = resultadoMigracion.data;
                    }

                    marcarMigracionRealizada();
                }

                this.aplicarDatos(datos);
                this.errorSincronizacion = false;
                this.estadoSincronizacion = "Información sincronizada con el servidor";
            } catch (error) {
                if (!this.errorSincronizacion) {
                    console.error("Error al sincronizar los datos:", error);
                }

                this.errorSincronizacion = true;
                this.estadoSincronizacion = "Sin conexión: no se pudo sincronizar";
            } finally {
                this.sincronizando = false;
            }
        },

        async guardarCambio(url, opciones = {}) {
            this.estadoSincronizacion = "Guardando en el servidor...";

            try {
                const respuesta = await fetch(url, {
                    headers: { "Content-Type": "application/json" },
                    ...opciones
                });
                const resultado = await respuesta.json();

                if (!respuesta.ok) {
                    throw new Error(resultado.error || "No se pudo guardar el cambio.");
                }

                this.aplicarDatos(resultado.data);
                this.errorSincronizacion = false;
                this.estadoSincronizacion = "Información sincronizada con el servidor";
                return true;
            } catch (error) {
                this.errorSincronizacion = true;
                this.estadoSincronizacion = "Error al guardar en el servidor";
                this.mensaje = error.message || "No se pudo guardar el cambio.";
                console.error("Error al guardar los datos:", error);
                return false;
            }
        },

        async registrarAlumno() {
            const nombre = this.nombre.trim();
            const grupo = this.grupo.trim();

            if (!nombre || !grupo) {
                this.mensaje = "Escribe el nombre y el grupo del alumno.";
                return;
            }

            const existe = this.alumnos.some(alumno =>
                alumno.nombre.toLowerCase() === nombre.toLowerCase() &&
                String(alumno.grupo).toLowerCase() === grupo.toLowerCase()
            );

            if (existe) {
                this.mensaje = "Este alumno ya está registrado en ese grupo.";
                return;
            }

            const guardado = await this.guardarCambio("/api/alumnos", {
                method: "POST",
                body: JSON.stringify({ nombre, grupo })
            });

            if (!guardado) {
                return;
            }

            this.nombre = "";
            this.grupo = "";
            this.mensaje = "Alumno registrado correctamente.";
        },

        async eliminarAlumno(id) {
            if (!confirm("¿Deseas eliminar este alumno?")) {
                return;
            }

            const guardado = await this.guardarCambio(
                `/api/alumnos/${encodeURIComponent(id)}`,
                { method: "DELETE" }
            );

            if (!guardado) {
                return;
            }

            if (String(this.alumnoSeleccionado) === String(id)) {
                this.alumnoSeleccionado = "";
                this.generarQR();
            }

            this.mensaje = "Alumno eliminado.";
        },

        generarQR() {
            const contenedor = document.getElementById("codigoQR");

            contenedor.innerHTML = "";

            if (!this.alumnoSeleccionado) {
                return;
            }

            if (typeof QRCode === "undefined") {
                this.mensaje = "No se pudo cargar la librería QR.";
                return;
            }

            new QRCode(contenedor, {
                text: String(this.alumnoSeleccionado),
                width: 180,
                height: 180,
                correctLevel: QRCode.CorrectLevel.H
            });
        },

        generarQRPagina() {
            const contenedor = document.getElementById("qrPagina");

            contenedor.innerHTML = "";

            if (typeof QRCode === "undefined") {
                this.mensaje = "No se pudo cargar la librería QR.";
                return;
            }

            const direccion = window.location.href.split("#")[0];

            new QRCode(contenedor, {
                text: direccion,
                width: 220,
                height: 220,
                correctLevel: QRCode.CorrectLevel.H
            });

            this.mensaje = "Código QR de acceso generado correctamente.";
        },

        async registrarAsistencia(codigo) {
            const guardado = await this.guardarCambio("/api/asistencias", {
                method: "POST",
                body: JSON.stringify({ alumnoId: String(codigo) })
            });

            if (guardado) {
                const asistencia = this.asistencias[0];
                this.mensaje = `Asistencia registrada: ${asistencia.nombre}.`;
            }
        },

        async marcarAtendido(id) {
            const asistencia = this.asistencias.find(
                elemento => elemento.id === id
            );

            if (!asistencia || asistencia.atendido) {
                return;
            }

            const guardado = await this.guardarCambio(
                `/api/asistencias/${encodeURIComponent(id)}`,
                { method: "PATCH" }
            );

            if (guardado) {
                this.mensaje = `${asistencia.nombre} ya fue atendido correctamente.`;
            }
        },

        async iniciarEscaner() {
            if (this.scanner || this.iniciandoEscaner) {
                return;
            }

            if (!window.isSecureContext) {
                this.mensaje = "La cámara necesita HTTPS o localhost.";
                return;
            }

            if (typeof Html5Qrcode === "undefined") {
                this.mensaje = "No se pudo cargar la librería para escanear QR.";
                return;
            }

            this.iniciandoEscaner = true;

            try {
                const scanner = new Html5Qrcode("reader");

                this.scanner = scanner;

                await scanner.start(
                    { facingMode: "environment" },
                    {
                        fps: 10,
                        qrbox: 250
                    },
                    async codigo => {
                        if (this.scanner !== scanner) return;

                        await this.detenerEscaner();
                        await this.registrarAsistencia(codigo);
                    },
                    () => {}
                );

                this.mensaje = "Cámara activada. Escanea el código QR del alumno.";

            } catch (error) {
                if (this.scanner) {
                    try {
                        await this.scanner.clear();
                    } catch {}
                }

                this.scanner = null;

                this.mensaje = "No se pudo iniciar la cámara. Verifica los permisos.";

                console.error("Error al iniciar el escáner QR:", error);

            } finally {
                this.iniciandoEscaner = false;
            }
        },

        async detenerEscaner() {
            if (!this.scanner) {
                return;
            }

            const scanner = this.scanner;

            this.scanner = null;

            try {
                if (scanner.isScanning) {
                    await scanner.stop();
                }

                await scanner.clear();

                this.mensaje = "Cámara detenida.";

            } catch (error) {
                console.error("Error al detener el escáner QR:", error);
            }
        }
    }
}).mount("#app");
