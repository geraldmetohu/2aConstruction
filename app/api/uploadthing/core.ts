import { getAuthSession } from "@/app/lib/auth/session.server";
import { createUploadthing, type FileRouter } from "uploadthing/next";
import { UploadThingError } from "uploadthing/server";
import { isCatalogueAdmin } from "@/app/lib/catalogue/validation";
import { IS_2A } from "@/app/lib/brand";

const f = createUploadthing();

/* -------------------------------------------
   ALLOWED ADMIN EMAILS
-------------------------------------------- */
const allowedEmails = [
  "geraldmetohu@gmail.com",
  "hasanajaleksios@icloud.com",
  "ensisako11@gmail.com",
];

/* -------------------------------------------
   ADMIN CHECK
-------------------------------------------- */
async function requireAdmin() {
  const { getUser } = getAuthSession();
  const user = await getUser();

  if (!user || !user.email) {
    throw new UploadThingError("Unauthorized: no user");
  }

  // The admins in ADMIN_EMAILS (same list as the dashboard); the three original 2A accounts as well on 2A's own copy.
  if (!isCatalogueAdmin(user, process.env.ADMIN_EMAILS) && !(IS_2A && allowedEmails.includes(user.email))) {
    throw new UploadThingError("Unauthorized: not allowed");
  }

  return { userId: user.id };
}

/** Snag photos: any signed-in account (clients photograph snags in their portal; the snag itself checks the project). */
async function requireSignedIn() {
  const user = await getAuthSession().getUser();
  if (!user?.email) throw new UploadThingError("Please sign in first");
  return { userId: user.email };
}

async function allowEstimatorUpload() {
  return { userId: "estimator-form" };
}

/* -------------------------------------------
   UPLOAD COMPLETE (Return URL)
-------------------------------------------- */
function onComplete({
  metadata,
  file,
}: {
  metadata: { userId: string };
  file: any;
}) {
  console.log("Upload complete for:", metadata.userId);
  console.log("File URL:", file?.url ?? file?.ufsUrl);

  return {
    uploadedBy: metadata.userId,
    url: file?.url ?? file?.ufsUrl,
  };
}

/* -------------------------------------------
   FILE ROUTER
-------------------------------------------- */
export const ourFileRouter = {
  imageUploader: f({
    image: {
      maxFileSize: "128MB",
      maxFileCount: 40,
    },
  })
    .middleware(requireAdmin)
    .onUploadComplete(onComplete),

  bannerImageRoute: f({
    image: {
      maxFileSize: "32MB", // photos are shrunk in the browser before upload
      maxFileCount: 1,
    },
  })
    .middleware(requireAdmin)
    .onUploadComplete(onComplete),

  beforeImageRoute: f({
    image: {
      maxFileSize: "32MB", // photos are shrunk in the browser before upload
      maxFileCount: 1,
    },
  })
    .middleware(requireAdmin)
    .onUploadComplete(onComplete),

  afterImageRoute: f({
    image: {
      maxFileSize: "32MB", // photos are shrunk in the browser before upload
      maxFileCount: 1,
    },
  })
    .middleware(requireAdmin)
    .onUploadComplete(onComplete),

  heroVideoRoute: f({
    video: {
      maxFileSize: "128MB",
      maxFileCount: 1,
    },
  })
    .middleware(requireAdmin)
    .onUploadComplete(onComplete),

  /* Job documents: plans, drawings, contracts, certificates (admin only). */
  documentUploader: f({
    pdf: { maxFileSize: "64MB", maxFileCount: 20 },
    image: { maxFileSize: "32MB", maxFileCount: 20 },
    text: { maxFileSize: "8MB", maxFileCount: 20 },
    blob: { maxFileSize: "64MB", maxFileCount: 20 },
  })
    .middleware(requireAdmin)
    .onUploadComplete(onComplete),

  /* Plans and documents from the client's portal: any signed-in account (the save checks the project is theirs). */
  clientDocumentUploader: f({
    pdf: { maxFileSize: "64MB", maxFileCount: 10 },
    image: { maxFileSize: "32MB", maxFileCount: 10 },
    blob: { maxFileSize: "64MB", maxFileCount: 10 },
  })
    .middleware(requireSignedIn)
    .onUploadComplete(onComplete),

  snagPhotoRoute: f({
    image: { maxFileSize: "16MB", maxFileCount: 1 }, // shrunk in the browser before upload
  })
    .middleware(requireSignedIn)
    .onUploadComplete(onComplete),

  estimatorUploader: f({
    image: {
      maxFileSize: "32MB",
      maxFileCount: 10,
    },
    video: {
      maxFileSize: "64MB",
      maxFileCount: 6,
    },
    pdf: {
      maxFileSize: "32MB",
      maxFileCount: 10,
    },
    text: {
      maxFileSize: "8MB",
      maxFileCount: 10,
    },
    blob: {
      maxFileSize: "32MB",
      maxFileCount: 10,
    },
  })
    .middleware(allowEstimatorUpload)
    .onUploadComplete(onComplete),
} satisfies FileRouter;

export type OurFileRouter = typeof ourFileRouter;

// Deleting uploads: see ./delete-file.ts (an admin-only server action).
