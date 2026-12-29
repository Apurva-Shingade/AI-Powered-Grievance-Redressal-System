"use client";

import { AnimatePresence, motion } from "framer-motion";
import React, { useState } from "react";
import "swiper/css";
import "swiper/css/effect-creative";
import "swiper/css/pagination";
import "swiper/css/autoplay";

import { cn } from "@/lib/utils";

const Skiper52 = () => {
  const images = [
    {
      src: "/pexels-dibakar-roy-2432543-26202097.webp",
      alt: "Drainage & road response",
      code: "# 01",
    },
    {
      src: "/pexels-tomfisk-5526877.webp",
      alt: "Water pollution audit",
      code: "# 02",
    },
    {
      src: "/pexels-francesco-ungaro-9953451.webp",
      alt: "Streetlight repair",
      code: "# 03",
    },
    {
      src: "/pexels-sametcolakoglu-12894972.webp",
      alt: "Transit bottleneck audit",
      code: "# 04",
    },
    {
      src: "/pexels-tieugiang007-35298887.webp",
      alt: "Emissions monitoring",
      code: "# 05",
    },
  ];

  return (
    <div className="flex h-full w-full items-center justify-center overflow-hidden bg-[#F7F5F0]">
      <HoverExpand_001 images={images} />
    </div>
  );
};

export { Skiper52 };

const HoverExpand_001 = ({
  images,
  className,
}: {
  images: { src: string; alt: string; code: string }[];
  className?: string;
}) => {
  const [activeImage, setActiveImage] = useState<number>(0);

  return (
    <motion.div
      initial={{ opacity: 0, translateY: 16 }}
      animate={{ opacity: 1, translateY: 0 }}
      transition={{
        duration: 0.35,
        delay: 0.15,
      }}
      className={cn("relative w-full", className)}
    >
      <div className="flex w-full items-stretch justify-center gap-2 sm:gap-2.5 h-64 sm:h-80">
        {images.map((image, index) => {
          const isActive = activeImage === index;
          return (
            <motion.div
              key={index}
              layout
              className="relative cursor-pointer overflow-hidden rounded-lg border border-[#E2DED5] min-w-0"
              style={{
                flexGrow: isActive ? 4.5 : 1,
                flexBasis: 0,
              }}
              transition={{ duration: 0.35, ease: "easeInOut" }}
              onClick={() => setActiveImage(index)}
              onHoverStart={() => setActiveImage(index)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image.src}
                width={1200}
                height={800}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
                alt={image.alt}
              />
              <AnimatePresence>
                {isActive && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    className="absolute inset-x-0 bottom-0 bg-[#0B2545] px-4 py-3 flex flex-col justify-end"
                  >
                    <p className="caption-4 font-mono uppercase tracking-wider text-[#93C5FD]">
                      {image.code}
                    </p>
                    <p className="title-3 text-white mt-1 line-clamp-1">
                      {image.alt}
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>
    </motion.div>
  );
};

export { HoverExpand_001 };
