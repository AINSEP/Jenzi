import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File, Paths } from 'expo-file-system';
import { Checked } from '../probe/kit';
export default function Manipulator() {
  return <Checked run={async () => {
    const source = await File.downloadFileAsync('https://picsum.photos/seed/jenzi-probe/400/300', new File(Paths.cache, `probe-${Date.now()}.jpg`));
    const context = ImageManipulator.manipulate(source.uri);
    context.resize({ width: 100 });
    const image = await (await context.renderAsync()).saveAsync({ format: SaveFormat.PNG });
    return `resized to ${image.width}x${image.height}`;
  }} />;
}
