import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { frames, type Screen, type SketchMark } from '../../src/shared/design.ts';

export const sampleBoardTitle = 'Samples: black and white';
const height = 844;
const directions = [
  { label: 'Editorial Mono', folder: 'editorial-mono', screens: [
    ['onboarding', 'Onboarding'], ['home-feed', 'Home feed'], ['article', 'Article'], ['saved', 'Saved'],
  ] },
  { label: 'Quiet Luxury', folder: 'quiet-luxury', screens: [
    ['boutique-home', 'Boutique home'], ['product-detail', 'Product detail'], ['bag', 'Bag'], ['order-confirmation', 'Order confirmation'],
  ] },
  { label: 'Technical Mono', folder: 'technical-mono', screens: [
    ['dashboard', 'Dashboard'], ['transactions', 'Transactions'], ['card-detail', 'Card detail'], ['settings', 'Settings'],
  ] },
] as const;

export async function loadSampleBoard(signal: AbortSignal): Promise<{ screens: Screen[]; sketch: SketchMark[] }> {
  // Resolve only manifest-owned paths. Embed styles and chrome when importing,
  // so the stored HTML is standalone and ordinary screen edits never touch the samples.
  const read = (file: string) => readFile(new URL('./samples/' + file, import.meta.url), { encoding: 'utf8', signal });
  const [base, status] = await Promise.all([read('phone.css'), read('status.html')]);
  const rows = await Promise.all(directions.map(async ({ label, folder, screens }, index) => {
    const y = 60 + index * 996;
    const css = await read(folder + '/style.css');
    const mark: SketchMark = { id: randomUUID(), kind: 'note', appearance: 'section-heading', text: label, x: 0, y: y - 58 };
    const phones = await Promise.all(screens.map(async ([file, title], column): Promise<Screen> => ({
      id: randomUUID(), title, frame: 'phone', revision: 1, contentHeight: height,
      x: column * (frames.phone.width + 44), y,
      html: '<!doctype html>\n<html lang="en">\n<head><title>' + title + '</title>\n<style>\n' + base + css +
        '</style></head>\n<body>\n' + status + await read(folder + '/' + file + '.html') +
        '\n<div class="home-indicator" aria-hidden="true"></div>\n</body>\n</html>',
    })));
    return { mark, phones };
  }));
  return { screens: rows.flatMap(row => row.phones), sketch: rows.map(row => row.mark) };
}
