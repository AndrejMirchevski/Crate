import { Component, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CoverArtService } from '../../../core/cover-art.service';
import { ArtistReleaseGroup } from '../../../core/musicbrainz.models';

/** A list of release groups: small cover (or placeholder), title and year, linking to the album page. */
@Component({
  imports: [RouterLink],
  selector: 'app-release-group-list',
  styleUrl: './release-group-list.scss',
  templateUrl: './release-group-list.html',
})
export class ReleaseGroupList {
  readonly releaseGroups = input.required<readonly ArtistReleaseGroup[]>();

  /** Release-group ids whose cover failed to load (shown as a placeholder instead). */
  protected readonly failedCovers = signal<ReadonlySet<string>>(new Set());

  private readonly coverArt = inject(CoverArtService);

  protected coverUrl(releaseGroupId: string): string {
    return this.coverArt.releaseGroupFront(releaseGroupId, 250);
  }

  protected onCoverError(releaseGroupId: string): void {
    this.failedCovers.update((ids) => new Set(ids).add(releaseGroupId));
  }

  protected year(date: string | undefined): string {
    return date?.slice(0, 4) ?? '';
  }
}
