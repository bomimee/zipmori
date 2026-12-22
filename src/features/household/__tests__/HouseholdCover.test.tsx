import { fireEvent, render, screen } from '@testing-library/react-native';
import { HouseholdCover } from '../HouseholdCover';
import { householdPhotoUrl } from '../householdPhoto';

jest.mock('../householdPhoto', () => ({ householdPhotoUrl: jest.fn() }));

// S22-H: a cover stored before the fix may be no image; it shows the household's first letter, not an empty square.
test('COM002_GroupImage shows the cover, and the first letter when the stored file cannot be drawn', async () => {
  jest.mocked(householdPhotoUrl).mockResolvedValue('https://signed/home/cover.jpg');
  await render(<HouseholdCover path="home/cover.jpg" name="햇살 가족" />);
  const cover = await screen.findByLabelText('햇살 가족 대표 사진');
  expect(cover.props.source).toEqual({ uri: 'https://signed/home/cover.jpg' });
  await fireEvent(cover, 'error', { nativeEvent: { error: 'unknown image format' } });
  expect(screen.queryByLabelText('햇살 가족 대표 사진')).toBeNull();
  expect(screen.getByText('햇', { includeHiddenElements: true })).toBeTruthy();
});

test('without a photo the first letter stands in', async () => {
  await render(<HouseholdCover path={null} name="햇살 가족" />);
  expect(screen.getByText('햇', { includeHiddenElements: true })).toBeTruthy();
  expect(householdPhotoUrl).not.toHaveBeenCalled();
});
