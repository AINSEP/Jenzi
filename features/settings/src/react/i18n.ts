import { SETTINGS_DIALOG_DICTIONARIES } from '@jini-ai/ui';

const spanish: Record<string, string> = {
  Dashboard: 'Inicio', 'Agent chat': 'Chat del agente', Studio: 'Estudio', 'Add-ons': 'Complementos',
  Administration: 'Administración', Observability: 'Observabilidad', Apps: 'Aplicaciones', Workspace: 'Espacio de trabajo',
  Design: 'Diseño', Templates: 'Plantillas',
  Main: 'Principal',
  Settings: 'Ajustes', Appearance: 'Apariencia', Secrets: 'Secretos', Trash: 'Papelera', Language: 'Idioma',
  'User interface': 'Interfaz de usuario', 'AI agent': 'Agente de IA', Storage: 'Almacenamiento', About: 'Acerca de',
  'Jenzi navigation': 'Navegación de Jenzi', 'Open navigation': 'Abrir navegación',
  'Close navigation': 'Cerrar navegación', 'Skip to content': 'Saltar al contenido',
  'Loading Jenzi…': 'Cargando Jenzi…', 'Jenzi could not open': 'No se pudo abrir Jenzi',
  Retry: 'Reintentar', 'Expand sidebar': 'Expandir barra lateral', 'Collapse sidebar': 'Contraer barra lateral',
  'Coming soon': 'Próximamente', Navigation: 'Navegación', 'Page history': 'Historial de páginas',
  'App controls': 'Controles de la aplicación', 'Go back': 'Atrás', 'Go forward': 'Adelante',
  'Toggle assistant': 'Mostrar u ocultar asistente', Theme: 'Tema', System: 'Sistema',
  Light: 'Claro', Dark: 'Oscuro', Version: 'Versión', Installed: 'Instalado',
  'Not found': 'No encontrado', 'Rescan local agents': 'Volver a buscar agentes locales',
  'Secret name': 'Nombre del secreto', 'Secret value': 'Valor del secreto', Scope: 'Ámbito',
  'Save secret': 'Guardar secreto', Replace: 'Reemplazar', Delete: 'Eliminar', Cancel: 'Cancelar',
  Themes: 'Temas', UI: 'Interfaz', 'Appearance sections': 'Secciones de apariencia',
  'Color mode': 'Modo de color', Font: 'Fuente', 'Accent color': 'Color de acento',
  'Theme default': 'Predeterminada del tema', 'Theme files': 'Archivos de tema', 'Theme name': 'Nombre del tema',
  'Theme file contents': 'Contenido del archivo de tema', 'This file can’t be used as a theme.': 'Este archivo no se puede usar como tema.', 'Upload theme.css': 'Subir theme.css', 'Import theme.css': 'Importar theme.css',
  'Export theme.css': 'Exportar theme.css', Duplicate: 'Duplicar', Remove: 'Quitar', 'Reset accent': 'Restablecer acento',
  'Your accent': 'Tu acento', 'The theme’s own accent': 'El acento del tema', 'Open Appearance': 'Abrir Apariencia',
  'How Jenzi looks on this computer. Every change applies at once.': 'Cómo se ve Jenzi en este equipo. Cada cambio se aplica al instante.',
  'Themes, color mode, font and accent color live on the Appearance page.': 'Los temas, el modo de color, la fuente y el color de acento están en la página Apariencia.',
  'Colors, fonts and shapes for every page and the assistant.':
    'Colores, fuentes y formas para todas las páginas y el asistente.',
  'Add a theme': 'Añadir un tema', 'What a theme needs': 'Qué necesita un tema', 'Export theme folder': 'Exportar carpeta del tema',
  'A theme is a folder that holds your own colors and fonts for light and dark. Upload the folder, or pick its files together.':
    'Un tema es una carpeta con tus propios colores y fuentes para claro y oscuro. Sube la carpeta o elige sus archivos juntos.',
  'A theme file (theme.css) holds colors, fonts and shapes. Export or duplicate the current theme to get a starting point.':
    'Un archivo de tema (theme.css) contiene colores, fuentes y formas. Exporta o duplica el tema actual para tener un punto de partida.',
  'Access Tokens': 'Tokens de acceso', Operations: 'Administración',
  'Jenzi settings': 'Ajustes de Jenzi', 'Settings sections': 'Secciones de ajustes',
  'Automatic cleanup': 'Limpieza automática',
  'Automatically clear old diagnostic and cache data': 'Eliminar automáticamente los datos antiguos de diagnóstico y caché',
  'Keep data for this many days': 'Días de conservación',
  'Daily cleanup covers old incident logs, local traces, temporary diagnostic files, preview caches and crash dumps.':
    'La limpieza diaria elimina registros de incidentes, trazas locales, archivos temporales de diagnóstico, cachés de vistas previas y volcados antiguos.',
  'Language, interface and the local AI agent for Jenzi on this computer.':
    'Idioma, interfaz y el agente de IA local de Jenzi en este equipo.',
  Soon: 'Pronto', Plugins: 'Complementos', 'Agent plugins': 'Complementos de agente', Skills: 'Habilidades',
  'Instructions for your assistant. Type /sk in chat to use one.': 'Instrucciones para tu asistente. Escribe /sk en el chat para usar una.',
  'App settings': 'Ajustes de la aplicación',
  'The assistant uses the plugins that are switched on here, in this app only.': 'El asistente usa los complementos activados aquí, solo en esta aplicación.',
  'Off for all apps': 'Desactivado para todas las aplicaciones',
  'No plugins installed yet.': 'Aún no hay complementos instalados.',
  'Plugin sections': 'Secciones de complementos', 'Agent plugin sections': 'Secciones de complementos de agente',
  Downloaded: 'Descargados', 'Add a plugin': 'Añadir un complemento', Marketplace: 'Mercado', Integrations: 'Integraciones',
  'Store API keys and tokens for Jenzi or for a specific project. Saved values are never displayed.':
    'Guarda claves de API y tokens para Jenzi o para un proyecto específico. Los valores guardados nunca se muestran.',
};
export const dictionaries = {
  en: SETTINGS_DIALOG_DICTIONARIES.en,
  es: { ...SETTINGS_DIALOG_DICTIONARIES.es, ...spanish },
};
export const translateShell = ({ locale, key }: { locale: string; key: string }) =>
  (locale === 'es' ? spanish[key] : undefined) ?? key;
