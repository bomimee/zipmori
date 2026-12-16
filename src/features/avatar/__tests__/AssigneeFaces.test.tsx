import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StickerArt } from '@/features/stickers/StickerArt';
import { ListRow } from '@/shared/ui/components';
import { AssigneeFaces } from '../AssigneeFaces';
import { Avatar } from '../Avatar';
import { defaultAvatarStyle } from '../avatars';

// S21-F: faces beside the assignee names are decoration; the row is still read as its title and detail.
const [me, mom, dad, kid] = ['me', 'mom', 'dad', 'kid'];

test('no faces when nobody is assigned', async () => {
  await render(<AssigneeFaces ids={[null]} me={me} />);
  expect(screen.queryByTestId('assignee-faces', { includeHiddenElements: true })).toBeNull();
});

test('up to three faces and how many more, hidden from screen readers', async () => {
  await render(<AssigneeFaces ids={[mom, dad, kid, me]} me={me} />);
  expect(screen.queryByTestId('assignee-faces')).toBeNull();
  const faces = screen.getByTestId('assignee-faces', { includeHiddenElements: true });
  expect(faces.props.accessibilityElementsHidden).toBe(true);
  expect(faces.props.importantForAccessibility).toBe('no-hide-descendants');
  // S21-H: the web reads neither of those, only aria-hidden.
  expect(faces.props['aria-hidden']).toBe(true);
  expect(screen.getByText('+1', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('+1')).toBeNull();
});

test('a list row with faces keeps its label and still opens', async () => {
  const onPress = jest.fn();
  await render(<ListRow title="빨래 개기" detail="오늘 · 담당 나 외 1명" onPress={onPress}
    leading={<AssigneeFaces ids={[mom, me]} me={me} />} />);
  const row = screen.getByRole('button', { name: '빨래 개기, 오늘 · 담당 나 외 1명' });
  const faces = screen.getByTestId('assignee-faces', { includeHiddenElements: true });
  // S21-H: the content fills the row, so the web button's centring class cannot pull it to the middle.
  expect(StyleSheet.flatten(faces.parent!.props.style)).toEqual(expect.objectContaining({ flexGrow: 1, flexDirection: 'row' }));
  await fireEvent.press(row);
  expect(onPress).toHaveBeenCalledTimes(1);
});

test('S21-H: unlabelled avatars and sticker art are hidden on the web too; a labelled avatar is still an image', async () => {
  await render(<>
    <Avatar style={defaultAvatarStyle(mom)} />
    <Avatar style={defaultAvatarStyle(dad)} label="아빠 아바타" />
    <StickerArt id="lamp" />
  </>);
  expect(screen.getAllByRole('image')).toHaveLength(1);
  expect(screen.getByRole('image', { name: '아빠 아바타' }).props['aria-hidden']).toBe(false);
  type Node = { props?: Record<string, unknown>; children?: (Node | string)[] | null };
  const hidden = (node: Node | Node[] | string | null): number => {
    if (!node || typeof node === 'string') return 0;
    if (Array.isArray(node)) return node.reduce((sum, child) => sum + hidden(child), 0);
    return (node.props?.['aria-hidden'] === true ? 1 : 0) + (node.children ?? []).reduce((sum: number, child) => sum + hidden(child), 0);
  };
  expect(hidden(screen.toJSON() as Node | Node[] | null)).toBe(2);
});
