import { SETTINGS_DIALOG_DICTIONARIES } from '@jini-ai/ui';

const spanish: Record<string, string> = {
  Dashboard: 'Inicio', 'Agent chat': 'Chat del agente', Studio: 'Estudio', 'Add-ons': 'Complementos',
  Administration: 'Administración', Apps: 'Aplicaciones', Workspace: 'Espacio de trabajo',
  Design: 'Diseño', Board: 'Tablero', Templates: 'Plantillas',
  Settings: 'Ajustes', Secrets: 'Secretos', Trash: 'Papelera', Language: 'Idioma',
  'User interface': 'Interfaz de usuario', 'AI agent': 'Agente de IA', About: 'Acerca de',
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
  'Access Tokens': 'Tokens de acceso', Operations: 'Administración',
  'Store API keys and tokens for Jenzi or for a specific project. Saved values are never displayed.':
    'Guarda claves de API y tokens para Jenzi o para un proyecto específico. Los valores guardados nunca se muestran.',
};
export const dictionaries = {
  en: SETTINGS_DIALOG_DICTIONARIES.en,
  es: { ...SETTINGS_DIALOG_DICTIONARIES.es, ...spanish },
};
export const translateShell = ({ locale, key }: { locale: string; key: string }) =>
  (locale === 'es' ? spanish[key] : undefined) ?? key;
