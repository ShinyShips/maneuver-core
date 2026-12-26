/** Long enough to fill a phone screen and show how a robot is built. */
const MAX_PHOTO_EDGE = 1024;

/** About 100 KB as a file. Base64 text is a third longer. */
const TARGET_PHOTO_LENGTH = 135_000;

/** The most Remote sync accepts. `firestore.rules` has the same limit. */
export const MAX_SHARED_PHOTO_LENGTH = 300_000;

const JPEG_PREFIX = 'data:image/jpeg;base64,';

/** Tried in order until the photo is small enough. */
const ATTEMPTS = [
  { edge: MAX_PHOTO_EDGE, quality: 0.75 },
  { edge: MAX_PHOTO_EDGE, quality: 0.6 },
  { edge: 800, quality: 0.6 },
  { edge: 800, quality: 0.45 },
] as const;

function drawJpeg(
  image: CanvasImageSource,
  width: number,
  height: number,
  { edge, quality }: { edge: number; quality: number }
): string {
  const scale = Math.min(1, edge / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot resize photos.');
  // JPEG has no transparency, so a see-through picture would turn black.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/** Makes a photo small enough to store and share. Returns it as a JPEG data URL. */
export function shrinkPhoto(image: CanvasImageSource, width: number, height: number): string {
  if (!width || !height) throw new Error('The photo is empty.');
  let photo = '';
  for (const attempt of ATTEMPTS) {
    photo = drawJpeg(image, width, height, attempt);
    if (photo.length <= TARGET_PHOTO_LENGTH) break;
  }
  return photo;
}

/** Shrinks a photo from an address, such as a data URL or an uploaded file's object URL. */
export async function shrinkPhotoFrom(url: string): Promise<string> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return shrinkPhoto(image, image.naturalWidth, image.naturalHeight);
}

/** A copy that is safe to share. Photos saved before shrinking was added stay full size locally. */
export async function prepareSharedPhoto(photo: string): Promise<string> {
  const shared =
    photo.startsWith(JPEG_PREFIX) && photo.length <= TARGET_PHOTO_LENGTH
      ? photo
      : await shrinkPhotoFrom(photo);
  if (!shared.startsWith(JPEG_PREFIX) || shared.length > MAX_SHARED_PHOTO_LENGTH) {
    throw new Error('The photo could not be made small enough to share.');
  }
  return shared;
}
