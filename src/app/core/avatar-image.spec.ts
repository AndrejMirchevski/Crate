import {
  AVATAR_SIZE,
  AvatarError,
  MAX_AVATAR_FILE_BYTES,
  centerSquare,
  checkAvatarFile,
  encodeAvatar,
  formatMegabytes,
  prepareAvatar,
} from './avatar-image';

/**
 * What can be tested here: jsdom (the test browser) has no canvas and can't decode images. So the
 * checks and the arithmetic are tested as plain functions, and for the canvas steps the browser
 * parts (createImageBitmap, getContext, toBlob) are replaced by fakes that record what they were
 * asked to do. What the real picture looks like is checked by hand in a real browser.
 */

const file = (type: string, size = 1000, name = 'photo') => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size }); // without writing megabytes of data
  return f;
};

describe('checkAvatarFile', () => {
  it('accepts JPEG, PNG and WebP up to 5 MB', () => {
    expect(checkAvatarFile({ type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(checkAvatarFile({ type: 'image/png', size: 1000 })).toBeNull();
    expect(checkAvatarFile({ type: 'image/webp', size: MAX_AVATAR_FILE_BYTES })).toBeNull(); // exactly 5 MB is fine
  });

  it('refuses other types with a clear message', () => {
    for (const type of ['image/gif', 'image/svg+xml', 'image/heic', 'application/pdf', '']) {
      expect(checkAvatarFile({ type, size: 1000 })).toBe('Choose a JPEG, PNG or WebP image.');
    }
  });

  it('refuses files over 5 MB, saying how big the file is', () => {
    expect(checkAvatarFile({ type: 'image/jpeg', size: MAX_AVATAR_FILE_BYTES + 1 })).toBe('That image is 5.0 MB. The limit is 5 MB.');
    expect(checkAvatarFile({ type: 'image/jpeg', size: 7.2 * 1024 * 1024 })).toBe('That image is 7.2 MB. The limit is 5 MB.');
  });

  it('refuses empty files', () => {
    expect(checkAvatarFile({ type: 'image/png', size: 0 })).toBe('That file is empty.');
  });
});

describe('formatMegabytes', () => {
  it('writes whole megabytes without decimals, others with one', () => {
    expect(formatMegabytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatMegabytes(1.25 * 1024 * 1024)).toBe('1.3 MB');
  });
});

describe('centerSquare', () => {
  it('cuts the sides off a landscape photo', () => {
    expect(centerSquare(1200, 800)).toEqual({ x: 200, y: 0, size: 800 });
  });

  it('cuts the top and bottom off a portrait photo', () => {
    expect(centerSquare(600, 1000)).toEqual({ x: 0, y: 200, size: 600 });
  });

  it('keeps a square as it is', () => {
    expect(centerSquare(256, 256)).toEqual({ x: 0, y: 0, size: 256 });
  });

  it('rounds down to whole pixels when the difference is odd', () => {
    expect(centerSquare(101, 100)).toEqual({ x: 0, y: 0, size: 100 });
    expect(centerSquare(103, 100)).toEqual({ x: 1, y: 0, size: 100 });
  });
});

/** A canvas whose toBlob answers with a blob of the given type per requested type (like a real browser). */
function fakeCanvas(answers: Record<string, string | null>) {
  const requested: string[] = [];
  const canvas = {
    toBlob: (callback: BlobCallback, type: string) => {
      requested.push(type);
      const answer = answers[type];
      callback(answer === null ? null : new Blob(['x'], { type: answer }));
    },
  } as unknown as HTMLCanvasElement;
  return { canvas, requested };
}

describe('encodeAvatar', () => {
  it('makes a WebP when the browser can', async () => {
    const { canvas, requested } = fakeCanvas({ 'image/webp': 'image/webp' });
    const image = await encodeAvatar(canvas);
    expect(image).toMatchObject({ contentType: 'image/webp', extension: 'webp' });
    expect(image.blob.type).toBe('image/webp');
    expect(requested).toEqual(['image/webp']); // no JPEG needed
  });

  it('falls back to JPEG when asking for WebP silently gives a PNG (what browsers without WebP do)', async () => {
    const { canvas, requested } = fakeCanvas({ 'image/webp': 'image/png', 'image/jpeg': 'image/jpeg' });
    const image = await encodeAvatar(canvas);
    expect(image).toMatchObject({ contentType: 'image/jpeg', extension: 'jpg' });
    expect(requested).toEqual(['image/webp', 'image/jpeg']);
  });

  it('fails with a message when neither works', async () => {
    const { canvas } = fakeCanvas({ 'image/webp': null, 'image/jpeg': 'image/png' });
    await expect(encodeAvatar(canvas)).rejects.toThrow("Your browser couldn't prepare the picture. Try another browser.");
  });
});

describe('prepareAvatar', () => {
  let drawImage: ReturnType<typeof vi.fn>;
  let fillRect: ReturnType<typeof vi.fn>;
  let close: ReturnType<typeof vi.fn>;
  let createImageBitmap: ReturnType<typeof vi.fn>;
  let canvases: HTMLCanvasElement[];

  beforeEach(() => {
    drawImage = vi.fn();
    fillRect = vi.fn();
    close = vi.fn();
    canvases = [];
    createImageBitmap = vi.fn(async () => ({ width: 1200, height: 800, close }));
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      canvases.push(this);
      return { drawImage, fillRect } as unknown as CanvasRenderingContext2D;
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback: BlobCallback, type?: string) =>
      callback(new Blob(['x'], { type })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('crops the centred square and draws it onto a 256x256 canvas, as WebP', async () => {
    const image = await prepareAvatar(file('image/jpeg'));

    // Phone photos are turned the right way up using their EXIF orientation.
    expect(createImageBitmap).toHaveBeenCalledWith(expect.any(File), { imageOrientation: 'from-image' });
    expect(canvases[0].width).toBe(AVATAR_SIZE);
    expect(canvases[0].height).toBe(AVATAR_SIZE);
    // Source: the middle 800x800 of the 1200x800 photo. Target: the whole 256x256 canvas.
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 200, 0, 800, 800, 0, 0, 256, 256);
    expect(image.contentType).toBe('image/webp');
  });

  it('paints a background first, so a transparent PNG does not turn black as JPEG', async () => {
    await prepareAvatar(file('image/png'));
    expect(fillRect).toHaveBeenCalledWith(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    expect(fillRect.mock.invocationCallOrder[0]).toBeLessThan(drawImage.mock.invocationCallOrder[0]);
  });

  it('frees the decoded image afterwards', async () => {
    await prepareAvatar(file('image/jpeg'));
    expect(close).toHaveBeenCalled();
  });

  it('refuses a wrong type or a too big file before decoding anything', async () => {
    await expect(prepareAvatar(file('image/gif'))).rejects.toThrow('Choose a JPEG, PNG or WebP image.');
    await expect(prepareAvatar(file('image/png', MAX_AVATAR_FILE_BYTES * 2))).rejects.toThrow('The limit is 5 MB.');
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('a file that cannot be decoded (damaged, or renamed) gets a clear message', async () => {
    createImageBitmap.mockRejectedValue(new DOMException('The source image could not be decoded.', 'InvalidStateError'));
    const preparing = prepareAvatar(file('image/png'));
    await expect(preparing).rejects.toBeInstanceOf(AvatarError);
    await expect(preparing).rejects.toThrow("Couldn't read that image. It may be damaged, or not really a JPEG, PNG or WebP.");
  });
});
