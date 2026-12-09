export * from '../../composition/design-contract.ts';

export function designPath(id: string, boardId?: string, screenId?: string) {
  return '/design?' + new URLSearchParams({ app: id, ...(boardId ? { board: boardId } : {}), ...(screenId ? { screen: screenId } : {}) });
}

export function referencePath(id: string, boardId: string, assetId?: string, name?: string) {
  return '/api/design/asset?' + new URLSearchParams({ app: id, board: boardId, ...(assetId ? { asset: assetId } : {}), ...(name ? { name } : {}) });
}
