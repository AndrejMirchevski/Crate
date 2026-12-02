import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CoverArtService } from '../../../core/cover-art.service';
import { Cover } from '../../../shared/cover/cover';
import { ArtistReleaseGroup } from '../../../core/musicbrainz.models';

/** A list of release groups: small cover (or placeholder), title and year, linking to the album page. */
@Component({
  imports: [RouterLink, Cover],
  selector: 'app-release-group-list',
  styleUrl: './release-group-list.scss',
  templateUrl: './release-group-list.html',
})
export class ReleaseGroupList {
  readonly releaseGroups = input.required<readonly ArtistReleaseGroup[]>();

  private readonly coverArt = inject(CoverArtService);

  protected coverUrl(releaseGroupId: string): string {
    return this.coverArt.releaseGroupFront(releaseGroupId, 250);
  }

  protected year(date: string | undefined): string {
    return date?.slice(0, 4) ?? '';
  }
}
