import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { AvatarService } from './avatar.service';

describe('AvatarService', () => {
  const service = () => TestBed.inject(AvatarService);

  it('builds the public Storage URL of a picture', () => {
    expect(service().url('u1/1733580000000.webp')).toBe(
      `${environment.supabaseUrl}/storage/v1/object/public/avatars/u1/1733580000000.webp`,
    );
  });

  it('is null when there is no picture', () => {
    expect(service().url(null)).toBeNull();
    expect(service().url(undefined)).toBeNull();
    expect(service().url('')).toBeNull();
  });

  it('encodes each part of the path, but keeps the folder separator', () => {
    expect(service().url('u1/a b#c.webp')).toMatch(/\/avatars\/u1\/a%20b%23c\.webp$/);
  });
});
