import { TestBed } from '@angular/core/testing';
import { CoverArtService } from './cover-art.service';

describe('CoverArtService', () => {
  const service = TestBed.inject(CoverArtService);

  it('builds the front cover URL of a release group for each size', () => {
    expect(service.releaseGroupFront('abc-123', 500)).toBe('https://coverartarchive.org/release-group/abc-123/front-500');
    expect(service.releaseGroupFront('abc-123', 250)).toBe('https://coverartarchive.org/release-group/abc-123/front-250');
  });

  it('encodes the id so it cannot change the path', () => {
    expect(service.releaseGroupFront('../x', 250)).toBe(
      'https://coverartarchive.org/release-group/..%2Fx/front-250',
    );
  });
});
